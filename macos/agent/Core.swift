import CryptoKit
import Foundation

// Rules for unattended site grants. Nothing here touches the keychain, the
// socket or the person at the Mac: those come in through the protocols below.

struct Fail: Error {
  let code: String
  let message: String
  init(_ code: String, _ message: String) { self.code = code; self.message = message }
}

enum Caller: Equatable { case anyone, app, browser }

struct Secrets: Codable { var username: String; var password: String; var totp: String? }

struct Fill: Codable { var request: String; var task: String; var at: Double; var codes: Int; var done: Bool
  var result: String? }

struct Grant: Codable {
  var id: String
  var item: String
  var title: String
  var site: String
  var frames: [String]
  var createdAt: Double
  var expiresAt: Double
  var state: String  // active, stale, revoked
  var secrets: Secrets?
  var fills: [Fill]
  var term: String  // once, today, always (until unused for 90 days)
  var project: String? = nil  // what the session called it; not verified
  var vault: String? = nil
  var retryAt: Double? = nil  // the owner said to try again after a hold
  var rejected: String? = nil  // mark of the password the site refused
}

/// A login the owner let the phone approve while the vault is locked.
struct Offer: Codable, Equatable {
  var item: String; var title: String; var sites: [String]
  var username: String; var password: String; var totp: String?
}

/// rule: off, chosen, all (everything but banks, payments and vaults).
struct Offers: Codable {
  var rule = "off"; var vault = ""; var items: [Offer] = []; var rejected: [String: String] = [:]
}

struct Device: Codable { var id: String; var name: String; var key: String; var at: Double }

struct Pending {
  var id: String; var kind: String; var site: String; var frames: [String]; var item: String; var project: String?
  var caller: String; var reason: String; var at: Double; var until: Double; var choices: [String]
  var payload: String?; var outcome: String?; var grant: String?; var deciding = false
  var chosen: String?  // by the phone, waiting for the vault to be opened
}

struct Account: Codable {
  var item: String; var title: String; var username: String; var sites: [String]
  var totp: Bool; var passkey: Bool
}

protocol Store {
  func load() throws -> [Grant]
  func save(_ grant: Grant) throws
  func logKey() throws -> Data
  func offers() throws -> Offers
  func save(offers: Offers) throws
  func devices() throws -> [Device]
  func save(devices: [Device]) throws
}

protocol Person { func confirm(_ text: String) -> Bool }

let idleSeconds = 90.0 * 86400  // "always" ends when it was not used this long
let phoneSeconds = 1800.0
let maxPerDay = 20
let pendingSeconds = 300.0
let codeSeconds = 600.0
let maxCodes = 3
let holdSeconds = 3600.0

/// Money and password vaults: never a standing grant, whatever was asked for.
/// The list cannot be complete; the owner can choose "once" for any site.
let onceDomains: Set<String> = [
  "paypal.com", "stripe.com", "wise.com", "revolut.com", "payoneer.com", "alipay.com", "tenpay.com", "95516.com",
  "unionpay.com", "paypay.ne.jp", "icbc.com.cn", "ccb.com", "boc.cn", "bankofchina.com", "abchina.com",
  "bankcomm.com", "cmbchina.com", "psbc.com", "citicbank.com", "cebbank.com", "cib.com.cn", "cmbc.com.cn",
  "spdb.com.cn", "pingan.com", "hxb.com.cn", "hsbc.com", "hsbc.com.hk", "hangseng.com", "chase.com",
  "bankofamerica.com", "wellsfargo.com", "citi.com", "capitalone.com", "americanexpress.com", "schwab.com",
  "fidelity.com", "interactivebrokers.com", "smbc.co.jp", "smbc-card.com", "mufg.jp", "mizuhobank.co.jp",
  "rakuten-bank.co.jp", "japanpost.jp", "sbisec.co.jp", "netbk.co.jp", "resonabank.co.jp", "coinbase.com",
  "binance.com", "kraken.com", "okx.com", "bitwarden.com", "bitwarden.eu", "1password.com", "1password.eu",
  "1password.ca", "lastpass.com", "dashlane.com", "keepersecurity.com", "keepersecurity.eu",
]

func onceOnly(_ site: String) -> Bool {
  guard let host = URLComponents(string: site)?.host else { return true }
  let parts = host.split(separator: ".")
  return parts.last == "bank" || parts.indices.contains { onceDomains.contains(parts[$0...].joined(separator: ".")) }
}

func midnight(after t: Double) -> Double {
  let day = Calendar.current.startOfDay(for: Date(timeIntervalSince1970: t))
  return Calendar.current.date(byAdding: .day, value: 1, to: day)!.timeIntervalSince1970
}

func iso(_ t: Double) -> String { ISO8601DateFormatter().string(from: Date(timeIntervalSince1970: t)) }

func clean(_ text: String, _ limit: Int = 80) -> String {
  let bad = CharacterSet.controlCharacters.union(CharacterSet(charactersIn: "\u{202A}\u{202B}\u{202C}\u{202D}\u{202E}\u{2066}\u{2067}\u{2068}\u{2069}\u{200B}\u{200E}\u{200F}\u{2028}\u{2029}"))
  return String(String(text.unicodeScalars.map { bad.contains($0) ? " " : Character($0) }).prefix(limit))
}

func masked(_ name: String) -> String {
  let parts = name.split(separator: "@", maxSplits: 1, omittingEmptySubsequences: false)
  let head = parts[0]
  let short = head.count < 3 ? "***" : "\(head.first!)***\(head.last!)"
  return clean(parts.count == 2 ? "\(short)@\(parts[1])" : short)
}

/// An origin exactly as a browser prints it, or nil. No path, no credentials,
/// no default port, lowercase ASCII host.
func origin(_ text: String) -> String? {
  guard text.count <= 300, let parts = URLComponents(string: text), parts.scheme == "https",
    let host = parts.host, !host.isEmpty, host.allSatisfy({ $0.isASCII }), host == host.lowercased(),
    parts.user == nil, parts.password == nil, parts.query == nil, parts.fragment == nil,
    parts.path.isEmpty, parts.port != 443, !host.hasSuffix(".")
  else { return nil }
  let printed = "https://" + host + (parts.port.map { ":\($0)" } ?? "")
  return printed == text ? text : nil
}

struct Totp {
  let secret: Data; let digits: Int; let period: Double; let algorithm: String

  init?(_ text: String) {
    var secretText = text, digits = 6, period = 30.0, algorithm = "SHA1"
    if text.lowercased().hasPrefix("otpauth://") {
      guard let c = URLComponents(string: text), c.host?.lowercased() == "totp" else { return nil }
      var values: [String: String] = [:]
      for q in c.queryItems ?? [] { values[q.name.lowercased()] = q.value }
      guard let s = values["secret"] else { return nil }
      secretText = s
      if let d = values["digits"] { guard let n = Int(d) else { return nil }; digits = n }
      if let p = values["period"] { guard let n = Double(p) else { return nil }; period = n }
      if let a = values["algorithm"] { algorithm = a.uppercased() }
    } else if text.contains("://") { return nil }
    guard (6...8).contains(digits), (15...120).contains(period), ["SHA1", "SHA256", "SHA512"].contains(algorithm),
      let bytes = Totp.base32(secretText), !bytes.isEmpty else { return nil }
    self.secret = bytes; self.digits = digits; self.period = period; self.algorithm = algorithm
  }

  static func base32(_ text: String) -> Data? {
    let alphabet = Array("ABCDEFGHIJKLMNOPQRSTUVWXYZ234567")
    var bits = 0, value = 0, out = Data()
    for ch in text.uppercased() where ch != " " && ch != "-" && ch != "=" {
      guard let n = alphabet.firstIndex(of: ch) else { return nil }
      value = (value << 5 | n) & 0xfff; bits += 5
      if bits >= 8 { bits -= 8; out.append(UInt8(value >> bits & 0xff)) }
    }
    return out
  }

  func code(at now: Double) -> (String, Double) {
    let step = UInt64(now / period)
    let message = withUnsafeBytes(of: step.bigEndian) { Data($0) }
    let key = SymmetricKey(data: secret)
    let mac: [UInt8]
    switch algorithm {
    case "SHA256": mac = Array(HMAC<SHA256>.authenticationCode(for: message, using: key))
    case "SHA512": mac = Array(HMAC<SHA512>.authenticationCode(for: message, using: key))
    default: mac = Array(HMAC<Insecure.SHA1>.authenticationCode(for: message, using: key))
    }
    let at = Int(mac[mac.count - 1] & 15)
    let n = (Int(mac[at] & 127) << 24 | Int(mac[at + 1]) << 16 | Int(mac[at + 2]) << 8 | Int(mac[at + 3]))
    var limit = 1
    for _ in 0..<digits { limit *= 10 }
    let text = String(n % limit)
    return (String(repeating: "0", count: digits - text.count) + text, (Double(step) + 1) * period)
  }
}

/// Appends one line per event, each carrying an HMAC over the previous one.
final class Log {
  let path: String
  private let key: SymmetricKey
  private var seq = 0
  private var last = ""
  private(set) var intact = true

  init(path: String, key: Data) {
    self.path = path; self.key = SymmetricKey(data: key)
    for entry in lines() {
      guard check(entry) else { intact = false; continue }
    }
  }

  private func lines() -> [[String: Any]] {
    guard let text = try? String(contentsOfFile: path, encoding: .utf8) else { return [] }
    return text.split(separator: "\n").map {
      (try? JSONSerialization.jsonObject(with: Data($0.utf8)) as? [String: Any]) ?? [:]
    }
  }

  private func mac(_ entry: [String: Any], _ before: String) -> String {
    var body = entry; body["mac"] = nil; body["prev"] = before
    let data = (try? JSONSerialization.data(withJSONObject: body, options: [.sortedKeys])) ?? Data()
    return HMAC<SHA256>.authenticationCode(for: data, using: key).map { String(format: "%02x", $0) }.joined()
  }

  private func check(_ entry: [String: Any]) -> Bool {
    let good = entry["seq"] as? Int == seq + 1 && entry["mac"] as? String == mac(entry, last)
    seq = max(seq, entry["seq"] as? Int ?? seq); last = entry["mac"] as? String ?? last
    return good
  }

  func add(_ now: Double, _ values: [String: Any]) throws {
    var entry = values
    entry["seq"] = seq + 1; entry["at"] = iso(now)
    let sum = mac(entry, last)
    entry["mac"] = sum
    let line = try JSONSerialization.data(withJSONObject: entry, options: [.sortedKeys]) + Data("\n".utf8)
    let fd = open(path, O_WRONLY | O_APPEND | O_CREAT | O_NOFOLLOW, 0o600)
    guard fd >= 0 else { throw Fail("internal", "The record could not be written.") }
    defer { close(fd) }
    guard line.withUnsafeBytes({ write(fd, $0.baseAddress, $0.count) }) == line.count, fsync(fd) == 0 else {
      throw Fail("internal", "The record could not be written.")
    }
    seq += 1; last = sum
  }

  func read(after: Int) -> [[String: Any]] {
    lines().filter { ($0["seq"] as? Int ?? 0) > after }.prefix(500).map { var e = $0; e["mac"] = nil; return e }
  }
}

final class Core {
  private let store: Store
  private let person: Person
  private let log: Log
  private let now: () -> Double
  private let lock = NSLock()
  private let pairing = NSLock()
  private var grants: [String: Grant] = [:]
  private var pending: [String: Pending] = [:]
  private var index: [Account]?
  private var appState = "not_setup"
  private var appVault = ""
  private let markKey: SymmetricKey
  private var holder: UUID?
  var wake: () -> Void = {}

  init(store: Store, person: Person, logPath: String, now: @escaping () -> Double) throws {
    self.store = store; self.person = person; self.now = now
    let key = try store.logKey()
    log = Log(path: logPath, key: key)
    markKey = SymmetricKey(data: HMAC<SHA256>.authenticationCode(for: Data("rejected password".utf8), using: SymmetricKey(data: key)))
    for g in try store.load() { grants[g.id] = g }
  }

  // The app keeps one connection open while it runs. When it goes, so does
  // what it told us about the vault.
  func dropped(_ connection: UUID) {
    lock.lock(); defer { lock.unlock() }
    if holder == connection { holder = nil; index = nil; if appState != "not_setup" { appState = "locked" } }
  }

  func handle(_ m: [String: Any], caller: Caller, connection: UUID) throws -> [String: Any] {
    guard m["v"] as? Int == 1, let op = m["op"] as? String else { throw Fail("bad_request", "Unknown message.") }
    // The keychain decides, not this process's memory: a second agent someone
    // started cannot go on using a grant that was revoked through the first.
    try refresh()
    switch op {
    case "status": return status()
    case "accounts": return try accounts(m)
    case "request": return try request(m)
    case "wait": return try wait(m)
    case "list": return list()
    case "revoke": return try revoke(m)
    case "log":
      lock.lock(); defer { lock.unlock() }
      return ["entries": log.read(after: m["after"] as? Int ?? 0), "intact": log.intact]
    case "answer": return try answer(m)
    case "pair": return try pair(m)
    case "unpair": return try unpair(m)
    case "devices": return ["devices": try store.devices().map { ["id": $0.id, "name": $0.name, "code": fingerprint($0.key), "pairedAt": iso($0.at)] }]
    case "offers": try need(.app, caller); return try offers(m)
    case "app_state": try need(.app, caller); return try setApp(m, connection)
    case "pending": try need(.app, caller); return waiting()
    case "approve": try need(.app, caller); return try approve(m)
    case "deny": try need(.app, caller); return try deny(m)
    case "fill": try need(.browser, caller); return try fill(m)
    case "outcome": try need(.browser, caller); return try outcome(m)
    default: throw Fail("bad_request", "Unknown operation.")
    }
  }

  private func refresh() throws {
    lock.lock(); defer { lock.unlock() }
    grants = [:]
    for g in try store.load() { grants[g.id] = g }
  }

  private func need(_ wanted: Caller, _ caller: Caller) throws {
    guard caller == wanted else {
      throw Fail("caller_denied", "This program may not do that. Only the signed KeyTomo app or chrome-use can.")
    }
  }

  private func text(_ m: [String: Any], _ key: String, _ limit: Int = 300) throws -> String {
    guard let s = m[key] as? String, !s.isEmpty, s.count <= limit else { throw Fail("bad_request", "Missing or invalid \(key).") }
    return s
  }

  private func uuid(_ m: [String: Any], _ key: String) throws -> String {
    guard let id = UUID(uuidString: try text(m, key)) else { throw Fail("bad_request", "\(key) must be a UUID.") }
    return id.uuidString.lowercased()
  }

  private func site(_ m: [String: Any], _ key: String) throws -> String {
    guard let o = origin(try text(m, key)) else { throw Fail("bad_request", "\(key) must be an https address without a path.") }
    return o
  }

  /// Tells one password from another without keeping it.
  private func mark(_ password: String) -> String {
    Data(HMAC<SHA256>.authenticationCode(for: Data(password.utf8), using: markKey)).base64EncodedString()
  }

  private func sameProject(_ g: Grant, _ project: String?) -> Bool { g.project == nil || g.project == project }

  /// When the last sign-in on this site was not seen to work: until then
  /// nothing is handed out there, for any account, unless the owner says so.
  private func held(_ g: Grant) -> Double? {
    let last = grants.values.filter { $0.site == g.site }.flatMap { $0.fills }.max { $0.at < $1.at }
    guard let last, last.result != "signed_in", last.at > now() - holdSeconds, last.at > max(g.createdAt, g.retryAt ?? 0) else { return nil }
    return last.at + holdSeconds
  }

  private func state(_ g: Grant) -> String { g.state == "active" && g.expiresAt <= now() ? "expired" : g.state }
  private func today(_ g: Grant) -> Int { g.fills.filter { $0.at > now() - 86400 }.count }

  private func status() -> [String: Any] {
    lock.lock(); defer { lock.unlock() }
    let active = grants.values.filter { state($0) == "active" }.count
    // Started before the app was opened: what is stored shows there is a vault.
    let known = appState == "not_setup" && (active > 0 || (try? store.offers())?.items.isEmpty == false)
    let shown = known ? "locked" : appState
    var out: [String: Any] = ["state": shown, "grants": active]
    if shown == "locked" { out["reason"] = "vault_locked" }
    return out
  }

  private func accounts(_ m: [String: Any]) throws -> [String: Any] {
    let site = try site(m, "site")
    lock.lock(); defer { lock.unlock() }
    func mark(_ item: String) -> String {
      let mine = grants.values.filter { $0.item == item && $0.site == site }.max { $0.createdAt < $1.createdAt }
      return mine.map(state) ?? "none"
    }
    if appState == "ready", let index {
      return ["scope": "vault", "accounts": index.filter { $0.sites.contains(site) }.map {
        ["item": $0.item, "title": $0.title, "username": $0.username, "totp": $0.totp, "passkey": $0.passkey, "grant": mark($0.item)]
      }]
    }
    return ["scope": "granted", "accounts": grants.values.filter { $0.site == site && $0.secrets != nil }.map {
      ["item": $0.item, "title": $0.title, "username": masked($0.secrets!.username), "totp": $0.secrets!.totp != nil, "passkey": false, "grant": state($0)]
    }]
  }

  /// Asks the owner, on this Mac or on a paired phone. `payload` is what the
  /// phone shows and signs; whoever carries it cannot change it.
  private func request(_ m: [String: Any]) throws -> [String: Any] {
    let site = try site(m, "site"), item = try uuid(m, "item")
    let project = (m["project"] as? String).map { clean($0) }.flatMap { $0.isEmpty ? nil : $0 }
    var frames = [site]
    if let extra = m["frame"] as? String {
      guard let o = origin(extra) else { throw Fail("bad_request", "frame must be an https address without a path.") }
      if o != site { frames.append(o) }
    }
    let phones = try !store.devices().isEmpty, offered = try store.offers()
    lock.lock()
    let mine = grants.values.filter { $0.item == item && $0.site == site && sameProject($0, project) && state($0) == "active"
      && Set(frames).isSubset(of: $0.frames) && !($0.term == "once" && !$0.fills.isEmpty) }
    let current = mine.max { $0.createdAt < $1.createdAt }
    if let current, held(current) == nil { lock.unlock(); return ["grant": current.id, "state": "allowed"] }
    if appState == "not_setup" && offered.items.isEmpty && current == nil { lock.unlock(); throw Fail("not_setup", "Open KeyTomo and connect a vault first.") }
    let kind = current == nil ? "sign_in" : "retry"
    let choices = current != nil ? ["retry"] : onceOnly(site) ? ["once"] : ["once", "today", "always"]
    pending = pending.filter { $0.value.at > now() - 3600 }
    let open = pending.values.filter { $0.outcome == nil && $0.until > now() }
    func told(_ p: Pending) -> [String: Any] {
      var out: [String: Any] = ["requestId": p.id, "kind": p.kind, "state": "waiting", "expiresAt": iso(p.until), "phone": p.payload != nil]
      if let payload = p.payload { out["payload"] = payload }
      return out
    }
    if let same = open.first(where: { $0.site == site && $0.item == item && $0.project == project && $0.kind == kind && $0.frames == frames }) {
      lock.unlock(); wake(); return told(same)
    }
    guard open.count < 10 else { lock.unlock(); throw Fail("rate_limited", "Ten requests are already waiting for the owner.") }
    var p = Pending(id: UUID().uuidString.lowercased(), kind: kind, site: site, frames: frames, item: item, project: project,
      caller: clean(m["caller"] as? String ?? ""), reason: clean(m["reason"] as? String ?? "", 200), at: now(),
      until: now() + (phones ? phoneSeconds : pendingSeconds), choices: choices)
    // The names come from the vault, never from whoever asks.
    var known: (title: String, username: String)?
    if let a = index?.first(where: { $0.item == item && $0.sites.contains(site) }) { known = (a.title, a.username) }
    else if let o = offered.items.first(where: { $0.item == item && $0.sites.contains(site) }) { known = (o.title, masked(o.username)) }
    else if let current, let s = current.secrets { known = (current.title, masked(s.username)) }
    if phones, let known {
      let body: [String: Any] = ["v": 1, "kind": kind, "mac": clean(Host.current().localizedName ?? "Mac"), "requestId": p.id, "nonce": UUID().uuidString.lowercased(), "project": project ?? "",
        "reason": p.reason, "caller": p.caller, "site": site, "frames": frames, "item": item, "title": known.title, "username": known.username,
        "choices": choices + ["deny"], "createdAt": iso(p.at), "expiresAt": iso(p.until)]
      p.payload = String(decoding: try JSONSerialization.data(withJSONObject: body, options: [.sortedKeys, .withoutEscapingSlashes]), as: UTF8.self)
    }
    pending[p.id] = p
    lock.unlock()
    wake()
    return told(p)
  }

  /// The owner's answer from a paired phone. Anyone may deliver it: only the
  /// phone's key, which it uses after Face ID, makes it count, and only for
  /// this one request.
  private func answer(_ m: [String: Any]) throws -> [String: Any] {
    let id = try uuid(m, "requestId"), choice = try text(m, "choice", 20), device = try uuid(m, "device")
    guard let signature = Data(base64Encoded: try text(m, "signature", 400)) else { throw Fail("bad_request", "Invalid signature.") }
    lock.lock(); defer { lock.unlock() }
    guard let phone = try store.devices().first(where: { $0.id == device }) else { throw Fail("caller_denied", "This phone is not paired.") }
    let offered = try store.offers()
    guard let p = pending[id], let payload = p.payload, p.outcome == nil, !p.deciding, p.chosen == nil, p.until > now() else {
      throw Fail("canceled", "This request has ended.")
    }
    let signed = Data("keytomo-answer-1\n\(payload)\n\(choice)\n\(device)".utf8)
    guard let raw = Data(base64Encoded: phone.key), let key = try? P256.Signing.PublicKey(x963Representation: raw),
      let proof = try? P256.Signing.ECDSASignature(derRepresentation: signature), key.isValidSignature(proof, for: signed) else {
      try log.add(now(), ["event": "refused", "code": "caller_denied", "site": p.site, "item": p.item, "requestId": id])
      throw Fail("caller_denied", "This answer was not signed by the paired phone.")
    }
    if choice == "deny" { pending[id]!.outcome = "denied"; return ["state": "denied"] }
    guard p.choices.contains(choice) else { throw Fail("bad_request", "This choice was not offered.") }
    if p.kind == "retry" { return try retry(p, by: phone.name) }
    if let o = offered.items.first(where: { $0.item == p.item && $0.sites.contains(p.site) }), !onceOnly(p.site) {
      return try issue(p, choice, title: o.title, Secrets(username: o.username, password: o.password, totp: o.totp), vault: offered.vault, by: phone.name)
    }
    // Only the open vault has it: the app picks this up, now or once unlocked.
    pending[id]!.chosen = choice
    try log.add(now(), ["event": "phone", "site": p.site, "item": p.item, "requestId": id, "term": choice, "by": phone.name])
    wake()
    return ["state": appState == "ready" ? "waiting" : "locked"]
  }

  private func retry(_ p: Pending, by: String) throws -> [String: Any] {
    guard var g = grants.values.filter({ $0.item == p.item && $0.site == p.site && sameProject($0, p.project) && state($0) == "active" })
      .max(by: { $0.createdAt < $1.createdAt }) else { throw Fail("no_grant", "The permission has ended.") }
    g.retryAt = now()
    try log.add(now(), ["event": "retry", "grant": g.id, "site": g.site, "item": g.item, "by": by])
    try store.save(g)
    grants[g.id] = g
    pending[p.id]!.outcome = "approved"; pending[p.id]!.grant = g.id
    return ["grant": g.id, "state": "allowed"]
  }

  /// With the lock held.
  private func issue(_ p: Pending, _ term: String, title: String, _ secrets: Secrets, vault: String?, by: String) throws -> [String: Any] {
    let until = term == "always" ? now() + idleSeconds : term == "today" ? midnight(after: now()) : now() + 86400
    let grant = Grant(id: UUID().uuidString.lowercased(), item: p.item, title: title, site: p.site, frames: p.frames,
      createdAt: now(), expiresAt: until, state: "active", secrets: secrets, fills: [], term: term, project: p.project, vault: vault)
    // Recorded first: no grant exists without its line in the log.
    try log.add(now(), ["event": "grant", "grant": grant.id, "site": grant.site, "item": grant.item, "term": term, "project": p.project ?? "", "caller": p.caller, "by": by])
    try store.save(grant)
    grants[grant.id] = grant
    for var old in grants.values where old.id != grant.id && old.item == p.item && old.site == p.site && old.project == p.project && old.secrets != nil {
      old.state = "revoked"; old.secrets = nil
      grants[old.id] = old
      try store.save(old)
    }
    pending[p.id]!.outcome = "approved"; pending[p.id]!.grant = grant.id
    return ["grant": grant.id, "state": "allowed"]
  }

  /// A phone's public key. The code in the prompt is worked out from the key,
  /// so a key swapped on the way shows a different code from the phone's.
  private func pair(_ m: [String: Any]) throws -> [String: Any] {
    let id = try uuid(m, "device"), name = clean(try text(m, "name"), 40), key = try text(m, "key", 200)
    guard let raw = Data(base64Encoded: key), raw.count == 65, (try? P256.Signing.PublicKey(x963Representation: raw)) != nil else {
      throw Fail("bad_request", "key must be a P-256 public key.")
    }
    guard pairing.try() else { throw Fail("rate_limited", "Another phone is being paired.") }
    defer { pairing.unlock() }
    let code = fingerprint(raw.base64EncodedString())
    guard person.confirm(String(format: L.pair, name, code)) else { throw Fail("canceled", "Not confirmed.") }
    lock.lock(); defer { lock.unlock() }
    var all = try store.devices().filter { $0.id != id }
    guard all.count < 5 else { throw Fail("rate_limited", "Five phones are paired. Remove one first.") }
    all.append(Device(id: id, name: name, key: raw.base64EncodedString(), at: now()))
    try log.add(now(), ["event": "pair", "device": id, "name": name])
    try store.save(devices: all)
    return ["device": id, "code": code]
  }

  private func unpair(_ m: [String: Any]) throws -> [String: Any] {
    let id = try uuid(m, "device")
    lock.lock(); defer { lock.unlock() }
    try store.save(devices: try store.devices().filter { $0.id != id })
    try log.add(now(), ["event": "unpair", "device": id])
    return [:]
  }

  /// The open vault tells what the phone may approve while it is locked, and
  /// brings changed and deleted logins up to date. Without `rule` nothing is
  /// widened, so nobody is asked.
  private func offers(_ m: [String: Any]) throws -> [String: Any] {
    let vault = try text(m, "vault")
    var next = try store.offers()
    guard let raw = m["items"] else { return ["rule": next.rule, "items": next.items.map { $0.item }, "vault": next.vault] }
    guard let data = try? JSONSerialization.data(withJSONObject: raw), let given = try? JSONDecoder().decode([Offer].self, from: data) else {
      throw Fail("bad_request", "Invalid items.")
    }
    let all: [Offer] = given.compactMap {
      var o = $0
      o.item = o.item.lowercased(); o.title = clean(o.title)
      o.sites = o.sites.filter { origin($0) != nil }
      if let t = o.totp, Totp(t) == nil { o.totp = nil }
      return o.sites.isEmpty || o.password.isEmpty ? nil : o
    }
    let known = Dictionary(all.map { ($0.item, $0) }, uniquingKeysWith: { a, _ in a })
    let rule = m["rule"] as? String ?? (next.vault == vault ? next.rule : "off")
    guard ["off", "chosen", "all"].contains(rule) else { throw Fail("bad_request", "Unknown rule.") }
    let chosen = Set((m["chosen"] as? [String])?.map { $0.lowercased() } ?? next.items.map { $0.item })
    let before = next.vault == vault ? Dictionary(next.items.map { ($0.item, Set($0.sites)) }, uniquingKeysWith: { a, _ in a }) : [:]
    // A sync from another vault leaves this one's choice alone.
    let mine = next.vault == vault || m["rule"] != nil
    if mine {
      let items: [Offer] = rule == "off" ? [] : known.values.compactMap {
        var o = $0
        o.sites = o.sites.filter { !onceOnly($0) }
        // Chosen by hand: a new address on a login needs a new yes.
        if rule == "chosen", m["rule"] == nil { o.sites = o.sites.filter { before[o.item]?.contains($0) == true } }
        return o.sites.isEmpty || (rule == "chosen" && !chosen.contains(o.item)) ? nil : o
      }.sorted { $0.item < $1.item }
      if m["rule"] != nil, rule != "off" {
        let wider = next.vault != vault || (rule == "all" && next.rule != "all") || items.contains { !Set($0.sites).isSubset(of: before[$0.item] ?? []) }
        if wider {
          guard person.confirm(rule == "all" ? L.offerAll : String(format: L.offerSome, items.count)) else { throw Fail("canceled", "Not confirmed.") }
        }
      }
      // Asked without the lock; a sign-in may have been refused meanwhile.
      lock.lock(); defer { lock.unlock() }
      next.rejected = try store.offers().rejected.filter { item, bad in known[item].map { mark($0.password) == bad } ?? false }
      next.items = items.filter { next.rejected[$0.item] == nil }
      if m["rule"] != nil { try log.add(now(), ["event": "offers", "rule": rule, "count": next.items.count]) }
      next.rule = rule; next.vault = vault
      try store.save(offers: next)
    }
    lock.lock(); defer { lock.unlock() }
    let complete = m["complete"] as? Bool == true
    for var g in grants.values where g.vault == vault && g.state != "revoked" && state(g) != "expired" {
      if let o = known[g.item], o.sites.contains(g.site) {
        // A new password also mends a permission the old one had ended.
        if g.state == "stale", let bad = g.rejected, bad != mark(o.password) { g.state = "active"; g.rejected = nil; g.retryAt = now() }
        else if g.state != "active" || g.term == "once" || (g.secrets?.password == o.password && g.secrets?.username == o.username && g.secrets?.totp == o.totp) { continue }
        g.secrets = Secrets(username: o.username, password: o.password, totp: o.totp)
        try log.add(now(), ["event": "update", "grant": g.id, "site": g.site, "item": g.item])
      } else if complete {
        g.state = "revoked"; g.secrets = nil
        try log.add(now(), ["event": "revoke", "grant": g.id, "site": g.site, "item": g.item, "code": "login_removed"])
      } else { continue }
      try store.save(g)
      grants[g.id] = g
    }
    return ["rule": next.rule, "items": next.items.map { $0.item }, "vault": next.vault]
  }

  private func wait(_ m: [String: Any]) throws -> [String: Any] {
    let id = try uuid(m, "requestId")
    let until = Date().addingTimeInterval(Double(min(max(m["timeout"] as? Int ?? 120, 0), 300)))
    while true {
      lock.lock(); let p = pending[id]; lock.unlock()
      guard let p else { throw Fail("canceled", "This request is not known or has ended.") }
      if let outcome = p.outcome {
        guard outcome == "approved", let grant = p.grant else { throw Fail("canceled", "The owner did not allow this.") }
        return ["grant": grant]
      }
      if !p.deciding && p.until <= now() { throw Fail("canceled", "The request timed out.") }
      if Date() >= until { throw Fail("waiting", "No answer yet.") }
      Thread.sleep(forTimeInterval: 0.2)
    }
  }

  private func list() -> [String: Any] {
    lock.lock(); defer { lock.unlock() }
    return ["grants": grants.values.sorted { $0.createdAt < $1.createdAt }.map {
      ["id": $0.id, "item": $0.item, "title": $0.title, "site": $0.site, "frames": $0.frames, "createdAt": iso($0.createdAt),
       "expiresAt": iso($0.expiresAt), "state": state($0), "usedToday": today($0), "term": $0.term,
       "project": $0.project ?? "", "held": state($0) == "active" ? held($0).map(iso) as Any? ?? NSNull() : NSNull(), "totp": $0.secrets?.totp != nil] as [String: Any]
    }]
  }

  private func revoke(_ m: [String: Any]) throws -> [String: Any] {
    let id = try uuid(m, "grant")
    lock.lock(); defer { lock.unlock() }
    guard var g = grants[id] else { throw Fail("no_grant", "No such grant.") }
    if g.state != "revoked" || g.secrets != nil {
      g.state = "revoked"; g.secrets = nil
      grants[id] = g  // refused from here on, even if the keychain write fails
      try store.save(g)
      try log.add(now(), ["event": "revoke", "grant": id, "site": g.site, "item": g.item])
    }
    return ["grant": id, "state": "revoked"]
  }

  private func setApp(_ m: [String: Any], _ connection: UUID) throws -> [String: Any] {
    let state = try text(m, "state")
    guard ["not_setup", "locked", "ready", "unreachable"].contains(state) else { throw Fail("bad_request", "Unknown state.") }
    var fresh: [Account]?
    if let raw = m["accounts"] {
      guard let data = try? JSONSerialization.data(withJSONObject: raw),
        let list = try? JSONDecoder().decode([Account].self, from: data) else { throw Fail("bad_request", "Invalid accounts.") }
      fresh = list.map { Account(item: $0.item.lowercased(), title: clean($0.title), username: masked($0.username), sites: $0.sites, totp: $0.totp, passkey: $0.passkey) }
    }
    lock.lock(); defer { lock.unlock() }
    holder = connection; appState = state
    appVault = m["vault"] as? String ?? ""
    index = state == "ready" ? fresh ?? index : nil
    return [:]
  }

  private func waiting() -> [String: Any] {
    lock.lock(); defer { lock.unlock() }
    return ["requests": pending.values.filter { $0.outcome == nil && !$0.deciding && $0.until > now() }
      .sorted { $0.at < $1.at }.map {
        ["requestId": $0.id, "kind": $0.kind, "site": $0.site, "frames": $0.frames, "item": $0.item, "project": $0.project ?? "", "caller": $0.caller,
         "reason": $0.reason, "choices": $0.choices, "chosen": $0.chosen ?? ""] as [String: Any]
      }]
  }

  private func deny(_ m: [String: Any]) throws -> [String: Any] {
    let id = try uuid(m, "requestId")
    lock.lock(); defer { lock.unlock() }
    guard pending[id] != nil else { throw Fail("canceled", "This request has ended.") }
    if pending[id]!.outcome == nil { pending[id]!.outcome = "denied" }
    return [:]
  }

  /// From the open app. A phone's answer has been checked already; everything
  /// else needs Touch ID or the Mac password now.
  private func approve(_ m: [String: Any]) throws -> [String: Any] {
    let id = try uuid(m, "requestId")
    lock.lock()
    guard let p = pending[id], p.outcome == nil, !p.deciding, p.until > now() else { lock.unlock(); throw Fail("canceled", "This request has ended.") }
    lock.unlock()
    let places = p.frames.joined(separator: ", ")
    if p.kind == "retry" {
      guard person.confirm(String(format: L.retry, places)) else { throw Fail("canceled", "Not confirmed.") }
      lock.lock(); defer { lock.unlock() }
      guard pending[id]?.outcome == nil else { throw Fail("canceled", "This request has ended.") }
      return try retry(p, by: "mac")
    }
    let title = clean(try text(m, "title", 1000))
    let username = try text(m, "username", 1000), password = try text(m, "password", 10000)
    let term = try p.chosen ?? text(m, "term", 20)
    guard p.choices.contains(term) else { throw Fail("bad_request", "This choice was not offered.") }
    var seed: String?
    if let t = m["totp"] as? String, !t.isEmpty {
      guard Totp(t) != nil else { throw Fail("unsupported", "This item's one-time code type is not supported.") }
      seed = t
    }
    lock.lock()
    guard pending[id]?.outcome == nil, pending[id]?.deciding == false else { lock.unlock(); throw Fail("canceled", "This request has ended.") }
    pending[id]!.deciding = true
    lock.unlock()
    let about = p.project.map { String(format: L.project, $0) } ?? ""
    let yes = p.chosen != nil || person.confirm(String(format: L.confirm(term), clean(username), places) + about)
    lock.lock(); defer { lock.unlock() }
    pending[id]!.deciding = false
    guard yes, pending[id]!.outcome == nil else { pending[id]!.outcome = "denied"; throw Fail("canceled", "Not confirmed.") }
    return try issue(p, term, title: title, Secrets(username: username, password: password, totp: seed), vault: appVault, by: p.chosen == nil ? "mac" : "phone")
  }

  private func fill(_ m: [String: Any]) throws -> [String: Any] {
    let request = try uuid(m, "requestId"), task = try uuid(m, "task"), item = try uuid(m, "item")
    let site = try self.site(m, "site"), frame = try self.site(m, "frame")
    guard let fields = m["fields"] as? [String], !fields.isEmpty, Set(fields).count == fields.count,
      fields == ["totp"] || Set(fields).isSubset(of: ["username", "password"]) else {
      throw Fail("bad_request", "fields must be username and password, or totp alone.")
    }
    let caller = clean(m["caller"] as? String ?? "")
    let project = (m["project"] as? String).map { clean($0) }
    lock.lock(); defer { lock.unlock() }
    func refuse(_ code: String, _ message: String, _ g: Grant?) throws -> Never {
      try log.add(now(), ["event": "refused", "code": code, "grant": g?.id ?? "", "site": site, "item": item, "caller": caller])
      throw Fail(code, message)
    }
    let mine = grants.values.filter { $0.item == item }.sorted { $0.createdAt > $1.createdAt }
    let here = mine.filter { $0.site == site && sameProject($0, project) }
    guard var g = here.first(where: { state($0) == "active" }) ?? here.first else {
      if mine.isEmpty { try refuse("no_grant", "The owner has not allowed this item.", nil) }
      if let one = mine.first(where: { $0.site == site }) { try refuse("no_grant", "This item is allowed for another project.", one) }
      try refuse("site_mismatch", "This item is allowed for another site.", mine[0])
    }
    guard g.frames.contains(frame) else { try refuse("site_mismatch", "The sign-in frame is on a site the owner did not see.", g) }
    switch state(g) {
    case "active": break
    case "expired": try refuse("expired", "The grant has expired.", g)
    case "stale": try refuse("stale", "The site rejected this password. The owner has to confirm again.", g)
    default: try refuse("revoked", "The grant was revoked.", g)
    }
    guard let secrets = g.secrets else { try refuse("revoked", "The grant was revoked.", g) }
    g.fills.removeAll { $0.at <= now() - 86400 }

    var out: [String: Any] = [:]
    if fields == ["totp"] {
      guard let seed = secrets.totp, let totp = Totp(seed) else { try refuse("unsupported", "This item has no one-time code.", g) }
      guard let i = g.fills.lastIndex(where: { $0.task == task && !$0.done && $0.at > now() - codeSeconds }) else {
        try refuse("bad_request", "Ask for the code after filling the password in the same task.", g)
      }
      guard g.fills[i].codes < maxCodes else { try refuse("rate_limited", "Too many codes for one sign-in.", g) }
      g.fills[i].codes += 1
      let (code, until) = totp.code(at: now())
      out = ["totp": code, "expiresAt": iso(until)]
    } else {
      // One password per task and site, whichever account it is for.
      let used = grants.values.contains { $0.site == site && $0.fills.contains { $0.task == task && $0.at > now() - 86400 } }
      if used { try refuse("rate_limited", "This task already signed in to this site once.", g) }
      // By site, not by task: the caller picks the task number.
      if let until = held(g) {
        try refuse("held", "The last sign-in on this site was not confirmed. Request it again and the owner can choose to retry, or wait until \(iso(until)).", g)
      }
      if g.fills.count >= 3, g.fills.suffix(3).allSatisfy({ $0.result != "signed_in" && $0.result != "accepted" }) {
        g.state = "stale"; g.rejected = mark(secrets.password); g.secrets = nil
        try store.save(g)
        try refuse("stale", "Three sign-ins in a row were not confirmed. The owner has to confirm again.", g)
      }
      if g.term == "once", !g.fills.isEmpty { try refuse("expired", "This was allowed for one sign-in and has been used.", g) }
      guard g.fills.count < maxPerDay else { try refuse("rate_limited", "The daily limit was reached.", g) }
      g.fills.append(Fill(request: request, task: task, at: now(), codes: 0, done: false))
      if fields.contains("username") { out["username"] = secrets.username }
      if fields.contains("password") { out["password"] = secrets.password }
      if g.term == "once" {
        // Only the code for this same sign-in is left.
        g.rejected = mark(secrets.password)  // in case the site refuses it
        g.secrets!.password = ""
        g.expiresAt = min(g.expiresAt, now() + codeSeconds)
      }
    }
    // Counted and recorded before anything leaves.
    try store.save(g)
    grants[g.id] = g
    try log.add(now(), ["event": "fill", "grant": g.id, "site": site, "item": item, "fields": fields, "caller": caller, "requestId": request])
    return ["grant": g.id, "values": out]
  }

  private func outcome(_ m: [String: Any]) throws -> [String: Any] {
    let request = try uuid(m, "requestId"), result = try text(m, "result")
    // accepted: the site took the password and wants a step only a person can do.
    guard ["signed_in", "accepted", "rejected", "unknown"].contains(result) else { throw Fail("bad_request", "Unknown result.") }
    lock.lock(); defer { lock.unlock() }
    guard var g = grants.values.first(where: { $0.fills.contains { $0.request == request } }),
      let i = g.fills.firstIndex(where: { $0.request == request }) else { throw Fail("no_grant", "No such sign-in.") }
    if !g.fills[i].done {
      g.fills[i].done = true
      g.fills[i].result = result
      if result == "signed_in", g.term == "always", g.state == "active" { g.expiresAt = now() + idleSeconds }
      if g.term == "once", result != "accepted", result != "rejected" { g.secrets = nil; g.expiresAt = min(g.expiresAt, now()) }
      if result == "rejected" && g.state == "active" {
        // The same password must not come back through the phone.
        let bad = g.term == "once" ? g.rejected : g.secrets.map { mark($0.password) }
        g.rejected = bad
        if let bad {
          var offered = try store.offers()
          if offered.items.contains(where: { $0.item == g.item && mark($0.password) == bad }) {
            offered.items.removeAll { $0.item == g.item }
            offered.rejected[g.item] = bad
            try store.save(offers: offered)
          }
        }
        g.state = "stale"; g.secrets = nil
      }
      grants[g.id] = g
      try store.save(g)
      try log.add(now(), ["event": "outcome", "grant": g.id, "site": g.site, "item": g.item, "requestId": request, "outcome": result])
    }
    return ["state": state(g)]
  }
}

/// What the phone shows next to the same key: 60 bits, in groups of four.
func fingerprint(_ key: String) -> String {
  let alphabet = Array("ABCDEFGHJKLMNPQRSTUVWXYZ23456789")
  let hash = Array(SHA256.hash(data: Data("keytomo-phone-1\n\(key)".utf8)))
  let letters = hash.prefix(12).map { alphabet[Int($0 & 31)] }
  return stride(from: 0, to: 12, by: 4).map { String(letters[$0..<$0 + 4]) }.joined(separator: "-")
}

enum L {
  static let language = Locale.preferredLanguages.first ?? "en"
  static func pick(_ zh: String, _ en: String, _ ja: String) -> String {
    language.hasPrefix("zh") ? zh : language.hasPrefix("ja") ? ja : en
  }
  static func confirm(_ term: String) -> String {
    switch term {
    case "always": return pick("允许 AI 会话以后都用 %@ 登录 %@，可以随时收回", "let AI sessions sign in as %@ on %@ from now on, until you take it back",
      "AI セッションが今後 %@ で %@ にサインインすることを許可（いつでも取り消せます）")
    case "today": return pick("允许 AI 会话今天用 %@ 登录 %@", "let AI sessions sign in as %@ on %@ today", "AI セッションが今日 %@ で %@ にサインインすることを許可")
    default: return pick("允许 AI 会话用 %@ 登录 %@，只限一次", "let AI sessions sign in as %@ on %@, one time only", "AI セッションが %@ で %@ に一度だけサインインすることを許可")
    }
  }
  static var project: String { pick("（会话自称项目：%@）", " (project, as the session calls it: %@)", "（セッションの申告によるプロジェクト：%@）") }
  static var retry: String { pick("让 AI 会话在 %@ 再试一次登录", "let AI sessions try to sign in on %@ again", "AI セッションが %@ でもう一度サインインを試すことを許可") }
  static var pair: String { pick("以后可以用手机“%@”批准登录。请核对手机上显示的代码：%@", "approve sign-ins from the phone “%@”. The phone must show this code: %@",
    "スマートフォン「%@」でサインインを承認できるようにします。電話に表示されたコードと一致するか確認してください：%@") }
  static var offerAll: String { pick("KeyTomo 锁着时，也能在手机上批准除银行、付款、密码库以外的所有登录，包括以后新加的",
    "approve any login except banks, payments and password vaults from your phone, also while KeyTomo is locked and for logins added later",
    "KeyTomo のロック中でも、銀行・決済・パスワード保管庫以外のすべてのログイン（今後追加するものを含む）をスマートフォンで承認できるようにします") }
  static var offerSome: String { pick("KeyTomo 锁着时，也能在手机上批准选中的 %d 条登录", "approve the %d chosen logins from your phone, also while KeyTomo is locked",
    "KeyTomo のロック中でも、選んだ %d 件のログインをスマートフォンで承認できるようにします") }
}
