import AVFoundation
import Foundation
import MediaPlayer
import SwiftRs
import Tauri
import UIKit

private struct StartQueueArgs: Decodable {
  let segments: [String]
  let startIndex: Int?
  let rate: Double?
  let voiceId: String?
  let title: String?
  let subtitle: String?
  let sleepDeadlineMs: Int64?
}

private struct AppendQueueArgs: Decodable {
  let segments: [String]
  let subtitle: String?
}

private struct TruncateQueueArgs: Decodable {
  let maxLength: Int
}

private struct StepArgs: Decodable {
  let delta: Int
}

private struct SetRateArgs: Decodable {
  let rate: Double
}

private struct SetSleepDeadlineArgs: Decodable {
  let sleepDeadlineMs: Int64?
}

private struct NativeVoiceDto: Encodable {
  let id: String
  let name: String
  let lang: String
}

private struct NativeVoicesPayload: Encodable {
  let voices: [NativeVoiceDto]
}

private struct NativeAvailabilityPayload: Encodable {
  let available: Bool
  let platform: String
  let supportsBackground: Bool
}

private struct NativeSnapshotPayload: Encodable {
  let available: Bool
  let playing: Bool
  let paused: Bool
  let currentIndex: Int
  let totalSegments: Int
  let currentText: String
  let rate: Double
  let status: String
  let error: String?
}

private func clampUserRate(_ raw: Double) -> Double {
  guard raw.isFinite else { return 1.0 }
  return ((max(0.6, min(2.0, raw))) * 100.0).rounded() / 100.0
}

/// 将前端 0.6x–2.0x 语速映射为 iOS AVSpeechUtterance 合法速率：
/// 1.0x 对齐 AVSpeechUtteranceDefaultSpeechRate (~0.5)，避免直传 1.0 造成过快变调。
private func mapUserRateToAvRate(_ userRate: Double) -> Float {
  let r = Float(clampUserRate(userRate))
  let def = AVSpeechUtteranceDefaultSpeechRate
  let mapped: Float = r <= 1.0 ? def * r : def + (r - 1.0) * 0.22
  return max(AVSpeechUtteranceMinimumSpeechRate, min(AVSpeechUtteranceMaximumSpeechRate, mapped))
}

private func containsCjk(_ text: String) -> Bool {
  return text.range(of: "[\\u3040-\\u30ff\\u3400-\\u9fff\\uac00-\\ud7af]", options: .regularExpression) != nil
}

final class NativeTtsPlugin: Plugin, AVSpeechSynthesizerDelegate {
  private let synthesizer = AVSpeechSynthesizer()
  private var segments: [String] = []
  private var currentIndex: Int = 0
  private var userRate: Double = 1.0
  private var preferredVoiceId: String?
  private var displayTitle: String = "VsMReader 听书"
  private var displaySubtitle: String = ""
  private var playing: Bool = false
  private var paused: Bool = false
  private var status: String = "idle"
  private var lastError: String?
  private var sleepDeadlineMs: Int64?
  private var sleepTimer: DispatchSourceTimer?
  private var activeUtterance: AVSpeechUtterance?
  private var pausedByInterruption: Bool = false
  private var transitionBgTask: UIBackgroundTaskIdentifier = .invalid
  private var remoteCommandsConfigured: Bool = false
  private var observersConfigured: Bool = false

  override init() {
    super.init()
    synthesizer.delegate = self
    DispatchQueue.main.async {
      self.configureRemoteCommandsIfNeeded()
      self.configureAudioObserversIfNeeded()
    }
  }

  deinit {
    sleepTimer?.cancel()
    NotificationCenter.default.removeObserver(self)
    endTransitionBackgroundTask()
  }

  // MARK: - Tauri Commands

  @objc public func isAvailable(_ invoke: Invoke) {
    invoke.resolve(
      NativeAvailabilityPayload(
        available: true,
        platform: "ios",
        supportsBackground: true
      )
    )
  }

  @objc public func listVoices(_ invoke: Invoke) {
    let items = AVSpeechSynthesisVoice.speechVoices()
      .sorted { lhs, rhs in
        let lZh = lhs.language.lowercased().hasPrefix("zh") ? 0 : 1
        let rZh = rhs.language.lowercased().hasPrefix("zh") ? 0 : 1
        if lZh != rZh { return lZh < rZh }
        if lhs.language != rhs.language { return lhs.language < rhs.language }
        return lhs.name < rhs.name
      }
      .map { v in
        NativeVoiceDto(id: v.identifier, name: "\(v.name) (\(v.language))", lang: v.language)
      }
    invoke.resolve(NativeVoicesPayload(voices: items))
  }

  @objc public func startQueue(_ invoke: Invoke) {
    do {
      let args = try invoke.parseArgs(StartQueueArgs.self)
      DispatchQueue.main.async {
        let cleaned = args.segments.map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }.filter { !$0.isEmpty }
        guard !cleaned.isEmpty else {
          invoke.reject("朗读队列为空")
          return
        }
        self.activeUtterance = nil
        self.synthesizer.stopSpeaking(at: .immediate)
        self.segments = cleaned
        self.currentIndex = max(0, min(cleaned.count - 1, args.startIndex ?? 0))
        self.userRate = clampUserRate(args.rate ?? 1.0)
        self.preferredVoiceId = args.voiceId?.trimmingCharacters(in: .whitespacesAndNewlines).nilIfEmpty
        self.displayTitle = args.title?.trimmingCharacters(in: .whitespacesAndNewlines).nilIfEmpty ?? "VsMReader 听书"
        self.displaySubtitle = args.subtitle?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        self.sleepDeadlineMs = args.sleepDeadlineMs.flatMap { $0 > 0 ? $0 : nil }
        self.pausedByInterruption = false
        self.lastError = nil
        self.playing = true
        self.paused = false
        self.status = "playing"

        self.configureRemoteCommandsIfNeeded()
        self.configureAudioObserversIfNeeded()
        self.activateAudioSession()
        self.scheduleSleepTimer()
        self.speakCurrent()
        invoke.resolve(self.makeSnapshot())
      }
    } catch {
      invoke.reject(error.localizedDescription)
    }
  }

  @objc public func appendQueue(_ invoke: Invoke) {
    do {
      let args = try invoke.parseArgs(AppendQueueArgs.self)
      DispatchQueue.main.async {
        let cleaned = args.segments.map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }.filter { !$0.isEmpty }
        if !cleaned.isEmpty {
          self.segments.append(contentsOf: cleaned)
        }
        if let sub = args.subtitle?.trimmingCharacters(in: .whitespacesAndNewlines), !sub.isEmpty {
          self.displaySubtitle = sub
        }
        self.updateNowPlayingInfo()
        self.emitState()
        invoke.resolve(self.makeSnapshot())
      }
    } catch {
      invoke.reject(error.localizedDescription)
    }
  }

  @objc public func truncateQueue(_ invoke: Invoke) {
    do {
      let args = try invoke.parseArgs(TruncateQueueArgs.self)
      DispatchQueue.main.async {
        let safeMax = max(0, args.maxLength)
        if safeMax < self.segments.count {
          self.segments = Array(self.segments.prefix(safeMax))
          if self.segments.isEmpty {
            self.stopInternal(newStatus: "stopped")
          } else if self.currentIndex >= self.segments.count {
            self.currentIndex = self.segments.count - 1
          }
        }
        self.updateNowPlayingInfo()
        self.emitState()
        invoke.resolve(self.makeSnapshot())
      }
    } catch {
      invoke.reject(error.localizedDescription)
    }
  }

  @objc public func pause(_ invoke: Invoke) {
    DispatchQueue.main.async {
      self.pauseInternal(fromInterruption: false)
      invoke.resolve(self.makeSnapshot())
    }
  }

  @objc public func resume(_ invoke: Invoke) {
    DispatchQueue.main.async {
      self.resumeInternal()
      invoke.resolve(self.makeSnapshot())
    }
  }

  @objc public func stop(_ invoke: Invoke) {
    DispatchQueue.main.async {
      self.stopInternal(newStatus: "stopped")
      self.emitState()
      invoke.resolve(self.makeSnapshot())
    }
  }

  @objc public func step(_ invoke: Invoke) {
    do {
      let args = try invoke.parseArgs(StepArgs.self)
      DispatchQueue.main.async {
        self.stepInternal(delta: args.delta)
        invoke.resolve(self.makeSnapshot())
      }
    } catch {
      invoke.reject(error.localizedDescription)
    }
  }

  @objc public func setRate(_ invoke: Invoke) {
    do {
      let args = try invoke.parseArgs(SetRateArgs.self)
      DispatchQueue.main.async {
        self.userRate = clampUserRate(args.rate)
        if self.playing && !self.segments.isEmpty {
          self.activeUtterance = nil
          self.synthesizer.stopSpeaking(at: .immediate)
          self.speakCurrent()
        } else {
          self.updateNowPlayingInfo()
          self.emitState()
        }
        invoke.resolve(self.makeSnapshot())
      }
    } catch {
      invoke.reject(error.localizedDescription)
    }
  }

  @objc public func setSleepDeadline(_ invoke: Invoke) {
    do {
      let args = try invoke.parseArgs(SetSleepDeadlineArgs.self)
      DispatchQueue.main.async {
        self.sleepDeadlineMs = args.sleepDeadlineMs.flatMap { $0 > 0 ? $0 : nil }
        if self.playing && self.isSleepExpired() {
          self.stopInternal(newStatus: "sleep_timeout")
        } else {
          self.scheduleSleepTimer()
        }
        self.emitState()
        invoke.resolve(self.makeSnapshot())
      }
    } catch {
      invoke.reject(error.localizedDescription)
    }
  }

  @objc public func getState(_ invoke: Invoke) {
    DispatchQueue.main.async {
      invoke.resolve(self.makeSnapshot())
    }
  }

  // MARK: - Playback Internals

  private func pauseInternal(fromInterruption: Bool) {
    guard playing || paused else { return }
    if synthesizer.isSpeaking {
      _ = synthesizer.pauseSpeaking(at: .immediate)
    }
    playing = false
    paused = true
    status = "paused"
    if !fromInterruption {
      pausedByInterruption = false
    }
    updateNowPlayingInfo()
    emitState()
  }

  private func resumeInternal() {
    guard !segments.isEmpty else { return }
    if isSleepExpired() {
      stopInternal(newStatus: "sleep_timeout")
      emitState()
      return
    }
    activateAudioSession()
    pausedByInterruption = false
    playing = true
    paused = false
    status = "playing"
    lastError = nil
    scheduleSleepTimer()

    if synthesizer.isPaused && activeUtterance != nil {
      _ = synthesizer.continueSpeaking()
      updateNowPlayingInfo()
      emitState()
    } else {
      speakCurrent()
    }
  }

  private func stepInternal(delta: Int) {
    guard !segments.isEmpty else { return }
    activeUtterance = nil
    synthesizer.stopSpeaking(at: .immediate)
    currentIndex = max(0, min(segments.count - 1, currentIndex + delta))
    activateAudioSession()
    playing = true
    paused = false
    status = "playing"
    lastError = nil
    scheduleSleepTimer()
    speakCurrent()
  }

  private func stopInternal(newStatus: String) {
    sleepTimer?.cancel()
    sleepTimer = nil
    activeUtterance = nil
    if synthesizer.isSpeaking || synthesizer.isPaused {
      synthesizer.stopSpeaking(at: .immediate)
    }
    playing = false
    paused = false
    pausedByInterruption = false
    status = newStatus
    endTransitionBackgroundTask()
    MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
    deactivateAudioSession()
  }

  private func speakCurrent() {
    guard playing && !paused && !segments.isEmpty else { return }
    if isSleepExpired() {
      stopInternal(newStatus: "sleep_timeout")
      emitState()
      return
    }
    guard currentIndex >= 0 && currentIndex < segments.count else {
      stopInternal(newStatus: "completed")
      emitState()
      return
    }

    let text = segments[currentIndex]
    let utterance = AVSpeechUtterance(string: text)
    utterance.rate = mapUserRateToAvRate(userRate)
    utterance.preUtteranceDelay = 0.02
    utterance.postUtteranceDelay = 0.04

    if let vid = preferredVoiceId, let v = AVSpeechSynthesisVoice(identifier: vid) {
      utterance.voice = v
    } else {
      let lang = containsCjk(text) ? "zh-CN" : "en-US"
      utterance.voice = AVSpeechSynthesisVoice(language: lang)
    }

    activeUtterance = utterance
    synthesizer.speak(utterance)
    endTransitionBackgroundTask()
    updateNowPlayingInfo()
    emitState()
  }

  // MARK: - AVSpeechSynthesizerDelegate

  public func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didFinish utterance: AVSpeechUtterance) {
    DispatchQueue.main.async {
      guard self.playing && !self.paused && utterance === self.activeUtterance else { return }
      self.beginTransitionBackgroundTask()
      if self.isSleepExpired() {
        self.stopInternal(newStatus: "sleep_timeout")
        self.emitState()
        return
      }
      if self.currentIndex + 1 < self.segments.count {
        self.currentIndex += 1
        self.speakCurrent()
      } else {
        self.stopInternal(newStatus: "completed")
        self.emitState()
      }
    }
  }

  public func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didCancel utterance: AVSpeechUtterance) {
    // stop/step/setRate 会先清空 activeUtterance，避免取消回调误推进句序号
  }

  // MARK: - Audio Session / Interruptions / Sleep Timer

  private func activateAudioSession() {
    let session = AVAudioSession.sharedInstance()
    do {
      try session.setCategory(.playback, mode: .spokenAudio, options: [.allowBluetooth, .allowBluetoothA2DP])
      try session.setActive(true)
    } catch {
      lastError = "音频会话激活失败: \(error.localizedDescription)"
    }
  }

  private func deactivateAudioSession() {
    let session = AVAudioSession.sharedInstance()
    try? session.setActive(false, options: .notifyOthersOnDeactivation)
  }

  private func configureAudioObserversIfNeeded() {
    guard !observersConfigured else { return }
    observersConfigured = true
    NotificationCenter.default.addObserver(
      self,
      selector: #selector(handleAudioInterruption(_:)),
      name: AVAudioSession.interruptionNotification,
      object: AVAudioSession.sharedInstance()
    )
    NotificationCenter.default.addObserver(
      self,
      selector: #selector(handleAudioRouteChange(_:)),
      name: AVAudioSession.routeChangeNotification,
      object: AVAudioSession.sharedInstance()
    )
  }

  @objc private func handleAudioInterruption(_ notification: Notification) {
    guard let info = notification.userInfo,
      let typeVal = info[AVAudioSessionInterruptionTypeKey] as? UInt,
      let type = AVAudioSession.InterruptionType(rawValue: typeVal)
    else { return }

    DispatchQueue.main.async {
      switch type {
      case .began:
        if self.playing && !self.paused {
          self.pausedByInterruption = true
          self.pauseInternal(fromInterruption: true)
        }
      case .ended:
        let optsVal = info[AVAudioSessionInterruptionOptionKey] as? UInt ?? 0
        let opts = AVAudioSession.InterruptionOptions(rawValue: optsVal)
        if self.pausedByInterruption && opts.contains(.shouldResume) {
          self.pausedByInterruption = false
          self.resumeInternal()
        }
      @unknown default:
        break
      }
    }
  }

  @objc private func handleAudioRouteChange(_ notification: Notification) {
    guard let info = notification.userInfo,
      let reasonVal = info[AVAudioSessionRouteChangeReasonKey] as? UInt,
      let reason = AVAudioSession.RouteChangeReason(rawValue: reasonVal)
    else { return }

    if reason == .oldDeviceUnavailable {
      DispatchQueue.main.async {
        self.pauseInternal(fromInterruption: false)
      }
    }
  }

  private func isSleepExpired() -> Bool {
    guard let dl = sleepDeadlineMs else { return false }
    let nowMs = Int64(Date().timeIntervalSince1970 * 1000.0)
    return nowMs >= dl
  }

  private func scheduleSleepTimer() {
    sleepTimer?.cancel()
    sleepTimer = nil
    guard let dl = sleepDeadlineMs else { return }
    let nowMs = Int64(Date().timeIntervalSince1970 * 1000.0)
    let delayMs = max(200, dl - nowMs)
    let timer = DispatchSource.makeTimerSource(queue: DispatchQueue.main)
    timer.schedule(deadline: .now() + .milliseconds(Int(delayMs)))
    timer.setEventHandler { [weak self] in
      guard let self = self else { return }
      if (self.playing || self.paused) && self.isSleepExpired() {
        self.stopInternal(newStatus: "sleep_timeout")
        self.emitState()
      }
    }
    timer.resume()
    sleepTimer = timer
  }

  private func beginTransitionBackgroundTask() {
    endTransitionBackgroundTask()
    transitionBgTask = UIApplication.shared.beginBackgroundTask(withName: "VsMReaderTtsTransition") { [weak self] in
      self?.endTransitionBackgroundTask()
    }
  }

  private func endTransitionBackgroundTask() {
    if transitionBgTask != .invalid {
      UIApplication.shared.endBackgroundTask(transitionBgTask)
      transitionBgTask = .invalid
    }
  }

  // MARK: - Lock Screen / Control Center / AirPods

  private func configureRemoteCommandsIfNeeded() {
    guard !remoteCommandsConfigured else { return }
    remoteCommandsConfigured = true
    let center = MPRemoteCommandCenter.shared()

    center.playCommand.isEnabled = true
    center.playCommand.addTarget { [weak self] _ in
      self?.resumeInternal()
      return .success
    }

    center.pauseCommand.isEnabled = true
    center.pauseCommand.addTarget { [weak self] _ in
      self?.pauseInternal(fromInterruption: false)
      return .success
    }

    center.togglePlayPauseCommand.isEnabled = true
    center.togglePlayPauseCommand.addTarget { [weak self] _ in
      guard let self = self else { return .commandFailed }
      if self.playing {
        self.pauseInternal(fromInterruption: false)
      } else {
        self.resumeInternal()
      }
      return .success
    }

    center.nextTrackCommand.isEnabled = true
    center.nextTrackCommand.addTarget { [weak self] _ in
      self?.stepInternal(delta: 1)
      return .success
    }

    center.previousTrackCommand.isEnabled = true
    center.previousTrackCommand.addTarget { [weak self] _ in
      self?.stepInternal(delta: -1)
      return .success
    }

    center.stopCommand.isEnabled = true
    center.stopCommand.addTarget { [weak self] _ in
      self?.stopInternal(newStatus: "stopped")
      self?.emitState()
      return .success
    }
  }

  private func updateNowPlayingInfo() {
    guard playing || paused else {
      MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
      return
    }
    let progress = segments.isEmpty ? "" : "第 \(currentIndex + 1)/\(segments.count) 句"
    let artist = [displaySubtitle, progress].filter { !$0.isEmpty }.joined(separator: " · ")
    let currentText = segments.indices.contains(currentIndex) ? segments[currentIndex] : ""
    let info: [String: Any] = [
      MPMediaItemPropertyTitle: displayTitle,
      MPMediaItemPropertyArtist: artist.isEmpty ? "VsMReader 离线听书" : artist,
      MPMediaItemPropertyAlbumTitle: String(currentText.prefix(80)),
      MPMediaItemPropertyPlaybackDuration: Double(max(1, segments.count)),
      MPNowPlayingInfoPropertyElapsedPlaybackTime: Double(currentIndex),
      MPNowPlayingInfoPropertyPlaybackRate: playing ? 1.0 : 0.0,
    ]
    MPNowPlayingInfoCenter.default().nowPlayingInfo = info
  }

  private func makeSnapshot() -> NativeSnapshotPayload {
    let text = segments.indices.contains(currentIndex) ? segments[currentIndex] : ""
    return NativeSnapshotPayload(
      available: true,
      playing: playing,
      paused: paused,
      currentIndex: currentIndex,
      totalSegments: segments.count,
      currentText: text,
      rate: userRate,
      status: status,
      error: lastError
    )
  }

  private func emitState() {
    let snap = makeSnapshot()
    try? trigger("stateChange", data: snap)
  }
}

private extension String {
  var nilIfEmpty: String? {
    return isEmpty ? nil : self
  }
}

@_cdecl("init_plugin_native_tts")
func initPlugin() -> Plugin {
  return NativeTtsPlugin()
}
