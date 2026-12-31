import AppKit
import Foundation
import LocalAuthentication
import Security

let team = "6ZPXG4KVVS"
let group = team + ".com.leeguooooo.keytomo.grants"
let appId = "com.leeguooooo.bwupreview"
let browserId = "com.leeguoo.chrome-use"

/// One keychain item per grant, readable only by programs signed with the
/// KeyTomo access group. Never synced, never in a backup of another Mac.
final class Keychain: Store {
  private func query(_ service: String, _ account: String?) -> [CFString: Any] {
    var q: [CFString: Any] = [kSecClass: kSecClassGenericPassword, kSecAttrService: "com.leeguooooo.keytomo." + service,
      kSecAttrAccessGroup: group, kSecUseDataProtectionKeychain: true, kSecAttrSynchronizable: false]
    if let account { q[kSecAttrAccount] = account }
    return q
  }

  private func put(_ service: String, _ account: String, _ data: Data) throws {
    let q = query(service, account)
    var status = SecItemUpdate(q as CFDictionary, [kSecValueData: data] as CFDictionary)
    if status == errSecItemNotFound {
      var item = q
      item[kSecValueData] = data
      item[kSecAttrAccessible] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
      status = SecItemAdd(item as CFDictionary, nil)
    }
    guard status == errSecSuccess else { throw Fail("internal", "Keychain write failed (\(status)).") }
  }

  func load() throws -> [Grant] {
    var q = query("grant", nil)
    q[kSecReturnData] = true; q[kSecReturnAttributes] = true; q[kSecMatchLimit] = kSecMatchLimitAll
    var result: CFTypeRef?
    let status = SecItemCopyMatching(q as CFDictionary, &result)
    if status == errSecItemNotFound { return [] }
    guard status == errSecSuccess, let rows = result as? [[CFString: Any]] else { throw Fail("internal", "Keychain read failed (\(status)).") }
    return try rows.map {
      guard let data = $0[kSecValueData] as? Data else { throw Fail("internal", "Keychain read failed.") }
      return try JSONDecoder().decode(Grant.self, from: data)
    }
  }

  func save(_ grant: Grant) throws { try put("grant", grant.id, try JSONEncoder().encode(grant)) }

  // One record each, so a change is written whole or not at all.
  private func read<T: Decodable>(_ service: String, _ none: T) throws -> T {
    var q = query(service, "all")
    q[kSecReturnData] = true
    var result: CFTypeRef?
    let status = SecItemCopyMatching(q as CFDictionary, &result)
    if status == errSecItemNotFound { return none }
    guard status == errSecSuccess, let data = result as? Data else { throw Fail("internal", "Keychain read failed (\(status)).") }
    return try JSONDecoder().decode(T.self, from: data)
  }
  func offers() throws -> Offers { try read("offers", Offers()) }
  func save(offers: Offers) throws { try put("offers", "all", try JSONEncoder().encode(offers)) }
  func devices() throws -> [Device] { try read("devices", []) }
  func save(devices: [Device]) throws { try put("devices", "all", try JSONEncoder().encode(devices)) }

  func logKey() throws -> Data {
    var q = query("log", "key")
    q[kSecReturnData] = true
    var result: CFTypeRef?
    let status = SecItemCopyMatching(q as CFDictionary, &result)
    if status == errSecSuccess, let data = result as? Data, data.count == 32 { return data }
    guard status == errSecItemNotFound else { throw Fail("internal", "Keychain read failed (\(status)).") }
    var key = Data(count: 32)
    guard key.withUnsafeMutableBytes({ SecRandomCopyBytes(kSecRandomDefault, 32, $0.baseAddress!) }) == errSecSuccess else {
      throw Fail("internal", "No random bytes.")
    }
    try put("log", "key", key)
    return key
  }
}

struct Owner: Person {
  func confirm(_ text: String) -> Bool {
    let context = LAContext()
    context.touchIDAuthenticationAllowableReuseDuration = 0
    var error: NSError?
    guard context.canEvaluatePolicy(.deviceOwnerAuthentication, error: &error) else { return false }
    let wait = DispatchSemaphore(value: 0)
    var yes = false
    context.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: text) { ok, _ in yes = ok; wait.signal() }
    if wait.wait(timeout: .now() + 120) == .timedOut { context.invalidate(); return false }
    return yes
  }
}

/// Who is on the other end, decided by the kernel's audit token and the
/// program's signature, never by what it says.
func identify(_ fd: Int32) -> Caller {
  var token = audit_token_t()
  var size = socklen_t(MemoryLayout<audit_token_t>.size)
  guard getsockopt(fd, SOL_LOCAL, LOCAL_PEERTOKEN, &token, &size) == 0 else { return .anyone }
  let data = withUnsafeBytes(of: token) { Data($0) }
  var code: SecCode?
  guard SecCodeCopyGuestWithAttributes(nil, [kSecGuestAttributeAudit: data] as CFDictionary, [], &code) == errSecSuccess,
    let code else { return .anyone }
  for (id, who) in [(appId, Caller.app), (browserId, Caller.browser)] {
    // Hardened runtime, and none of the entitlements that let another process
    // put its own code into this one.
    let text = """
      anchor apple generic and identifier "\(id)" and certificate leaf[subject.OU] = "\(team)" \
      and !(entitlement["com.apple.security.get-task-allow"] exists) \
      and !(entitlement["com.apple.security.cs.allow-dyld-environment-variables"] exists) \
      and !(entitlement["com.apple.security.cs.disable-library-validation"] exists)
      """
    var requirement: SecRequirement?
    guard SecRequirementCreateWithString(text as CFString, [], &requirement) == errSecSuccess,
      SecCodeCheckValidity(code, [], requirement) == errSecSuccess else { continue }
    var still: SecStaticCode?
    var info: CFDictionary?
    guard SecCodeCopyStaticCode(code, [], &still) == errSecSuccess, let still,
      SecCodeCopySigningInformation(still, SecCSFlags(rawValue: kSecCSSigningInformation), &info) == errSecSuccess,
      let flags = (info as? [CFString: Any])?[kSecCodeInfoFlags] as? UInt32, flags & 0x10000 != 0 else { continue }
    return who
  }
  return .anyone
}

func folder() throws -> String {
  #if TESTING
  let home = NSHomeDirectory()
  #else
  // From the user database: HOME can be set by whoever starts the agent.
  guard let entry = getpwuid(getuid()), let dir = entry.pointee.pw_dir else { throw Fail("internal", "No home folder.") }
  let home = String(cString: dir)
  #endif
  let path = home + "/Library/Application Support/KeyTomo"
  try FileManager.default.createDirectory(atPath: path, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
  var info = stat()
  guard lstat(path, &info) == 0, info.st_mode & S_IFMT == S_IFDIR, info.st_uid == getuid() else {
    throw Fail("internal", "The KeyTomo folder is not safe to use.")
  }
  chmod(path, 0o700)
  return path
}

func listen(_ path: String) throws -> Int32 {
  let fd = socket(AF_UNIX, SOCK_STREAM, 0)
  var address = sockaddr_un()
  address.sun_family = sa_family_t(AF_UNIX)
  guard fd >= 0, path.utf8.count < MemoryLayout.size(ofValue: address.sun_path) else { throw Fail("internal", "The socket path is too long.") }
  withUnsafeMutableBytes(of: &address.sun_path) { $0.copyBytes(from: path.utf8) }
  let size = socklen_t(MemoryLayout<sockaddr_un>.size)
  func with<T>(_ body: (UnsafePointer<sockaddr>) -> T) -> T {
    withUnsafePointer(to: &address) { $0.withMemoryRebound(to: sockaddr.self, capacity: 1, body) }
  }
  // Another agent that answers keeps the socket; a dead one's is replaced.
  let probe = socket(AF_UNIX, SOCK_STREAM, 0)
  let alive = with { connect(probe, $0, size) } == 0
  close(probe)
  if alive { throw Fail("internal", "The agent is already running.") }
  unlink(path)
  umask(0o177)
  guard with({ bind(fd, $0, size) }) == 0, Darwin.listen(fd, 16) == 0 else { throw Fail("internal", "The socket could not be opened.") }
  return fd
}

func serve(_ fd: Int32, _ core: Core, _ who: Caller) {
  let id = UUID()
  defer { core.dropped(id); close(fd) }
  var on: Int32 = 1
  setsockopt(fd, SOL_SOCKET, SO_NOSIGPIPE, &on, socklen_t(MemoryLayout<Int32>.size))
  if who != .app {
    var limit = timeval(tv_sec: 330, tv_usec: 0)
    setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &limit, socklen_t(MemoryLayout<timeval>.size))
  }
  var buffer = Data()
  var chunk = [UInt8](repeating: 0, count: 16384)
  // The app's list of accounts can be long; nobody else has much to say.
  let limit = who == .app ? 4 << 20 : 16384
  while true {
    while let end = buffer.firstIndex(of: 10) {
      let line = buffer[buffer.startIndex..<end]
      var reply: [String: Any]
      do {
        guard let message = try? JSONSerialization.jsonObject(with: Data(line)) as? [String: Any] else { throw Fail("bad_request", "Invalid JSON.") }
        reply = try core.handle(message, caller: who, connection: id)
        reply["ok"] = true
      } catch let e as Fail { reply = ["ok": false, "code": e.code, "message": e.message] }
      catch { reply = ["ok": false, "code": "internal", "message": "The agent could not finish this."] }
      reply["v"] = 1
      buffer = Data(buffer[(end + 1)...])
      guard let out = try? JSONSerialization.data(withJSONObject: reply, options: [.sortedKeys, .withoutEscapingSlashes]) else { return }
      let bytes = [UInt8](out + Data("\n".utf8))
      var sent = 0
      while sent < bytes.count {
        let n = bytes[sent...].withUnsafeBytes { write(fd, $0.baseAddress, $0.count) }
        if n <= 0 { return }
        sent += n
      }
    }
    if buffer.count > limit { return }
    let n = read(fd, &chunk, chunk.count)
    if n <= 0 { return }
    buffer.append(contentsOf: chunk[0..<n])
  }
}

setvbuf(stdout, nil, _IOLBF, 0)
do {
  let path = try folder()
  #if TESTING
  // A separate build for the tests: no keychain, no prompt, callers by name.
  // The release build script refuses a binary that contains this marker.
  print("KEYTOMO-AGENT-TESTING-BUILD")
  final class Memory: Store {
    let file: String
    init(_ file: String) { self.file = file }
    func all() -> [String: Grant] { (try? JSONDecoder().decode([String: Grant].self, from: Data(contentsOf: URL(fileURLWithPath: file)))) ?? [:] }
    func load() -> [Grant] { Array(all().values) }
    func save(_ g: Grant) throws { var a = all(); a[g.id] = g; try JSONEncoder().encode(a).write(to: URL(fileURLWithPath: file)) }
    func side<T: Decodable>(_ name: String, _ none: T) -> T { (try? JSONDecoder().decode(T.self, from: Data(contentsOf: URL(fileURLWithPath: file + name)))) ?? none }
    func offers() -> Offers { side(".offers", Offers()) }
    func save(offers: Offers) throws { try JSONEncoder().encode(offers).write(to: URL(fileURLWithPath: file + ".offers")) }
    func devices() -> [Device] { side(".devices", []) }
    func save(devices: [Device]) throws { try JSONEncoder().encode(devices).write(to: URL(fileURLWithPath: file + ".devices")) }
    func logKey() -> Data { Data(repeating: 7, count: 32) }
  }
  struct Scripted: Person {
    func confirm(_ text: String) -> Bool { print("CONFIRM " + text); return !FileManager.default.fileExists(atPath: NSHomeDirectory() + "/deny") }
  }
  let clock: () -> Double = {
    let shift = (try? String(contentsOfFile: NSHomeDirectory() + "/shift", encoding: .utf8)).flatMap { Double($0.trimmingCharacters(in: .whitespacesAndNewlines)) } ?? 0
    return Date().timeIntervalSince1970 + shift
  }
  let core = try Core(store: Memory(NSHomeDirectory() + "/store.json"), person: Scripted(), logPath: path + "/grants.log", now: clock)
  let sockets: [(String, Caller)] = [("agent.sock", .anyone), ("app.sock", .app), ("browser.sock", .browser)]
  #else
  let core = try Core(store: Keychain(), person: Owner(), logPath: path + "/grants.log", now: { Date().timeIntervalSince1970 })
  core.wake = {
    guard let url = NSWorkspace.shared.urlForApplication(withBundleIdentifier: appId) else { return }
    NSWorkspace.shared.openApplication(at: url, configuration: NSWorkspace.OpenConfiguration())
  }
  let sockets: [(String, Caller?)] = [("agent.sock", nil)]
  #endif
  let slots = DispatchSemaphore(value: 32)
  for (name, fixed) in sockets {
    let fd = try listen(path + "/" + name)
    Thread.detachNewThread {
      while true {
        let peer = accept(fd, nil, nil)
        if peer < 0 { Thread.sleep(forTimeInterval: 0.05); continue }
        guard slots.wait(timeout: .now()) == .success else { close(peer); continue }
        Thread.detachNewThread {
          defer { slots.signal() }
          var uid = uid_t(), gid = gid_t()
          guard getpeereid(peer, &uid, &gid) == 0, uid == getuid() else { close(peer); return }
          #if TESTING
          serve(peer, core, fixed)
          #else
          serve(peer, core, fixed ?? identify(peer))
          #endif
        }
      }
    }
  }
  print("ready")
  RunLoop.main.run()
} catch {
  FileHandle.standardError.write(Data("KeyTomo agent: \((error as? Fail)?.message ?? "could not start")\n".utf8))
  exit(1)
}
