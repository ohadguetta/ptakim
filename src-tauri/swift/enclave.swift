// Keeps the vault key behind Touch ID or the Mac password, using a key that never leaves the Secure Enclave.
// The same CryptoKit calls work on iPhone, where the system asks for Face ID.
import CryptoKit
import Foundation
import LocalAuthentication

private let info = Data("ptakim vault key v1".utf8)

private func shared(_ secret: SharedSecret) -> SymmetricKey {
    secret.hkdfDerivedSymmetricKey(using: SHA256.self, salt: Data(), sharedInfo: info, outputByteCount: 32)
}

/// Output: length of the enclave key (2 bytes), the enclave key, a public key (65 bytes), the wrapped vault key.
/// Returns the output length, or -1.
@_cdecl("enclave_wrap")
public func enclaveWrap(_ key: UnsafePointer<UInt8>, _ askUser: Bool, _ out: UnsafeMutablePointer<UInt8>, _ capacity: Int) -> Int {
    #if targetEnvironment(simulator)
    // The simulator has no keys that ask for the user. enclaveUnwrap asks separately there, so the flow can still be tested.
    let flags: SecAccessControlCreateFlags = [.privateKeyUsage]
    #else
    let flags: SecAccessControlCreateFlags = askUser ? [.privateKeyUsage, .userPresence] : [.privateKeyUsage]
    #endif
    guard SecureEnclave.isAvailable,
          let access = SecAccessControlCreateWithFlags(nil, kSecAttrAccessibleWhenUnlockedThisDeviceOnly, flags, nil),
          let enclave = try? SecureEnclave.P256.KeyAgreement.PrivateKey(accessControl: access) else { return -1 }
    let once = P256.KeyAgreement.PrivateKey()
    guard let secret = try? once.sharedSecretFromKeyAgreement(with: enclave.publicKey),
          let box = try? AES.GCM.seal(Data(bytes: key, count: 32), using: shared(secret)).combined else { return -1 }
    let blob = enclave.dataRepresentation
    let all = Data([UInt8(blob.count >> 8), UInt8(blob.count & 255)]) + blob + once.publicKey.x963Representation + box
    guard all.count <= capacity else { return -1 }
    all.copyBytes(to: out, count: all.count)
    return all.count
}

/// Shows the system prompt, then writes the 32-byte vault key. Returns 0, 1 if the user cancelled, or 2 if the key cannot be used.
@_cdecl("enclave_unwrap")
public func enclaveUnwrap(_ data: UnsafePointer<UInt8>, _ length: Int, _ reason: UnsafePointer<CChar>, _ interactive: Bool, _ out: UnsafeMutablePointer<UInt8>) -> Int32 {
    let all = [UInt8](UnsafeBufferPointer(start: data, count: length))
    guard length > 2 else { return 2 }
    let end = 2 + Int(all[0]) << 8 + Int(all[1])
    guard length > end + 65 else { return 2 }
    let context = LAContext()
    context.localizedReason = String(cString: reason)
    context.interactionNotAllowed = !interactive
    #if targetEnvironment(simulator)
    let answered = DispatchSemaphore(value: 0)
    var allowed = false
    context.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: context.localizedReason) { ok, _ in allowed = ok; answered.signal() }
    answered.wait()
    guard allowed else { return 1 }
    #endif
    do {
        let enclave = try SecureEnclave.P256.KeyAgreement.PrivateKey(dataRepresentation: Data(all[2..<end]), authenticationContext: context)
        let once = try P256.KeyAgreement.PublicKey(x963Representation: Data(all[end..<(end + 65)]))
        let secret = try enclave.sharedSecretFromKeyAgreement(with: once)
        let key = try AES.GCM.open(AES.GCM.SealedBox(combined: Data(all[(end + 65)...])), using: shared(secret))
        guard key.count == 32 else { return 2 }
        key.copyBytes(to: out, count: 32)
        return 0
    } catch {
        return (error as NSError).domain == LAError.errorDomain ? 1 : 2
    }
}
