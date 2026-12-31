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
  var once: Bool? = nil  // good for one sign-in
}

struct Pending {
  var id: String; var site: String; var frames: [String]; var item: String; var days: Int
  var caller: String; var at: Double; var outcome: String?; var grant: String?; var deciding = false
  var once = false
}

struct Account: Codable {
  var item: String; var title: String; var username: String; var sites: [String]
  var totp: Bool; var passkey: Bool
}

protocol Store {
  func load() throws -> [Grant]
  func save(_ grant: Grant) throws
  func logKey() throws -> Data
}

protocol Person { func confirm(_ text: String) -> Bool }

let maxDays = 90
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
  private var grants: [String: Grant] = [:]
  private var pending: [String: Pending] = [:]
  private var index: [Account]?
  private var appState = "not_setup"
  private var holder: UUID?
  var wake: () -> Void = {}

  init(store: Store, person: Person, logPath: String, now: @escaping () -> Double) throws {
    self.store = store; self.person = person; self.now = now
    log = Log(path: logPath, key: try store.logKey())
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

  private func state(_ g: Grant) -> String { g.state == "active" && g.expiresAt <= now() ? "expired" : g.state }
  private func today(_ g: Grant) -> Int { g.fills.filter { $0.at > now() - 86400 }.count }

  private func status() -> [String: Any] {
    lock.lock(); defer { lock.unlock() }
    let active = grants.values.filter { state($0) == "active" }.count
    var out: [String: Any] = ["state": appState, "grants": active]
    if appState == "locked" { out["reason"] = "vault_locked" }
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

  private func request(_ m: [String: Any]) throws -> [String: Any] {
    let site = try site(m, "site"), item = try uuid(m, "item")
    let days = m["days"] as? Int ?? 30
    guard (1...maxDays).contains(days) else { throw Fail("bad_request", "days must be 1 to \(maxDays).") }
    let once = m["once"] as? Bool == true || onceOnly(site)
    var frames = [site]
    if let extra = m["frame"] as? String {
      guard let o = origin(extra) else { throw Fail("bad_request", "frame must be an https address without a path.") }
      if o != site { frames.append(o) }
    }
    lock.lock()
    if appState == "not_setup" { lock.unlock(); throw Fail("not_setup", "Open KeyTomo and connect a vault first.") }
    pending = pending.filter { $0.value.at > now() - 3600 }
    let open = pending.values.filter { $0.outcome == nil && $0.at > now() - pendingSeconds }
    if let same = open.first(where: { $0.site == site && $0.item == item && $0.days == days && $0.once == once && $0.frames == frames }) {
      lock.unlock(); wake(); return ["requestId": same.id]
    }
    guard open.count < 3 else { lock.unlock(); throw Fail("rate_limited", "Three requests are already waiting for the owner.") }
    let id = UUID().uuidString.lowercased()
    pending[id] = Pending(id: id, site: site, frames: frames, item: item, days: days, caller: clean(m["caller"] as? String ?? ""), at: now(), once: once)
    lock.unlock()
    wake()
    return ["requestId": id]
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
      if !p.deciding && p.at <= now() - pendingSeconds { throw Fail("canceled", "The request timed out.") }
      if Date() >= until { throw Fail("canceled", "No answer yet.") }
      Thread.sleep(forTimeInterval: 0.2)
    }
  }

  private func list() -> [String: Any] {
    lock.lock(); defer { lock.unlock() }
    return ["grants": grants.values.sorted { $0.createdAt < $1.createdAt }.map {
      ["id": $0.id, "item": $0.item, "title": $0.title, "site": $0.site, "frames": $0.frames, "createdAt": iso($0.createdAt),
       "expiresAt": iso($0.expiresAt), "state": state($0), "usedToday": today($0),
       "once": $0.once == true, "totp": $0.secrets?.totp != nil] as [String: Any]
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
    index = state == "ready" ? fresh ?? index : nil
    return [:]
  }

  private func waiting() -> [String: Any] {
    lock.lock(); defer { lock.unlock() }
    return ["requests": pending.values.filter { $0.outcome == nil && !$0.deciding && $0.at > now() - pendingSeconds }
      .sorted { $0.at < $1.at }.map {
        ["requestId": $0.id, "site": $0.site, "frames": $0.frames, "item": $0.item, "days": $0.days, "caller": $0.caller, "once": $0.once]
      }]
  }

  private func deny(_ m: [String: Any]) throws -> [String: Any] {
    let id = try uuid(m, "requestId")
    lock.lock(); defer { lock.unlock() }
    guard pending[id] != nil else { throw Fail("canceled", "This request has ended.") }
    if pending[id]!.outcome == nil { pending[id]!.outcome = "denied" }
    return [:]
  }

  private func approve(_ m: [String: Any]) throws -> [String: Any] {
    let id = try uuid(m, "requestId")
    let title = clean(try text(m, "title", 1000))
    let username = try text(m, "username", 1000), password = try text(m, "password", 10000)
    var seed: String?
    if let t = m["totp"] as? String, !t.isEmpty {
      guard Totp(t) != nil else { throw Fail("unsupported", "This item's one-time code type is not supported.") }
      seed = t
    }
    lock.lock()
    guard var p = pending[id], p.outcome == nil, !p.deciding, p.at > now() - pendingSeconds else {
      lock.unlock(); throw Fail("canceled", "This request has ended.")
    }
    // The owner may narrow a request, never widen it.
    if m["once"] as? Bool == true { p.once = true }
    if p.once { p.days = 1 }
    p.deciding = true; pending[id] = p
    lock.unlock()

    let places = p.frames.joined(separator: ", ")
    let yes = person.confirm(p.once ? String(format: L.confirmOnce, clean(username), places) : String(format: L.confirm, clean(username), places, p.days))

    lock.lock(); defer { lock.unlock() }
    pending[id]!.deciding = false
    guard yes, pending[id]!.outcome == nil else { pending[id]!.outcome = "denied"; throw Fail("canceled", "Not confirmed.") }
    let grant = Grant(id: UUID().uuidString.lowercased(), item: p.item, title: title, site: p.site, frames: p.frames,
      createdAt: now(), expiresAt: now() + Double(p.days) * 86400, state: "active",
      secrets: Secrets(username: username, password: password, totp: seed), fills: [], once: p.once)
    // Recorded first: no grant exists without its line in the log.
    try log.add(now(), ["event": "grant", "grant": grant.id, "site": grant.site, "item": grant.item, "days": p.days, "once": p.once, "caller": p.caller])
    try store.save(grant)
    grants[grant.id] = grant
    for var old in grants.values where old.id != grant.id && old.item == p.item && old.site == p.site && old.secrets != nil {
      old.state = "revoked"; old.secrets = nil
      grants[old.id] = old
      try store.save(old)
    }
    pending[id]!.outcome = "approved"; pending[id]!.grant = grant.id
    return ["grant": grant.id]
  }

  private func fill(_ m: [String: Any]) throws -> [String: Any] {
    let request = try uuid(m, "requestId"), task = try uuid(m, "task"), item = try uuid(m, "item")
    let site = try self.site(m, "site"), frame = try self.site(m, "frame")
    guard let fields = m["fields"] as? [String], !fields.isEmpty, Set(fields).count == fields.count,
      fields == ["totp"] || Set(fields).isSubset(of: ["username", "password"]) else {
      throw Fail("bad_request", "fields must be username and password, or totp alone.")
    }
    let caller = clean(m["caller"] as? String ?? "")
    lock.lock(); defer { lock.unlock() }
    func refuse(_ code: String, _ message: String, _ g: Grant?) throws -> Never {
      try log.add(now(), ["event": "refused", "code": code, "grant": g?.id ?? "", "site": site, "item": item, "caller": caller])
      throw Fail(code, message)
    }
    let mine = grants.values.filter { $0.item == item }.sorted { $0.createdAt > $1.createdAt }
    guard var g = mine.first(where: { $0.site == site }) else {
      if mine.isEmpty { try refuse("no_grant", "The owner has not allowed this item.", nil) }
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
      let last = grants.values.filter { $0.site == site }.flatMap { $0.fills }.max { $0.at < $1.at }
      if let last, last.result != "signed_in", last.at > now() - holdSeconds, last.at > g.createdAt {
        try refuse("rate_limited", "The last sign-in on this site was not confirmed. Try again after \(iso(last.at + holdSeconds)), or let the owner confirm again.", g)
      }
      if g.fills.count >= 3, g.fills.suffix(3).allSatisfy({ $0.result != "signed_in" && $0.result != "accepted" }) {
        g.state = "stale"; g.secrets = nil
        try store.save(g)
        try refuse("stale", "Three sign-ins in a row were not confirmed. The owner has to confirm again.", g)
      }
      if g.once == true, !g.fills.isEmpty { try refuse("expired", "This was allowed for one sign-in and has been used.", g) }
      guard g.fills.count < maxPerDay else { try refuse("rate_limited", "The daily limit was reached.", g) }
      g.fills.append(Fill(request: request, task: task, at: now(), codes: 0, done: false))
      if fields.contains("username") { out["username"] = secrets.username }
      if fields.contains("password") { out["password"] = secrets.password }
      if g.once == true {
        // Only the code for this same sign-in is left.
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
      if g.once == true, result != "accepted" { g.secrets = nil; g.expiresAt = min(g.expiresAt, now()) }
      if result == "rejected" && g.state == "active" { g.state = "stale"; g.secrets = nil }
      grants[g.id] = g
      try store.save(g)
      try log.add(now(), ["event": "outcome", "grant": g.id, "site": g.site, "item": g.item, "requestId": request, "outcome": result])
    }
    return ["state": state(g)]
  }
}

enum L {
  static let language = Locale.preferredLanguages.first ?? "en"
  static var confirm: String {
    if language.hasPrefix("zh") { return "允许 AI 会话在你不在时用 %@ 登录 %@，有效 %d 天" }
    if language.hasPrefix("ja") { return "不在時に AI セッションが %@ で %@ にサインインすることを %d 日間許可" }
    return "let AI sessions sign in as %@ on %@ while you are away, for %d days"
  }
  static var confirmOnce: String {
    if language.hasPrefix("zh") { return "允许 AI 会话用 %@ 登录 %@，只限一次" }
    if language.hasPrefix("ja") { return "AI セッションが %@ で %@ に一度だけサインインすることを許可" }
    return "let AI sessions sign in as %@ on %@, one time only"
  }
}
