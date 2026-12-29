//! Encryption for secure folders. One random key seals everything. It is stored twice, each time wrapped:
//! by a Secure Enclave key that needs Touch ID or the Mac password, and by the recovery code.
use chacha20poly1305::aead::{Aead, AeadCore, KeyInit, OsRng, Payload};
use chacha20poly1305::{XChaCha20Poly1305, XNonce};
use zeroize::Zeroizing;

pub type Key = Zeroizing<[u8; 32]>;
type Result<T> = std::result::Result<T, String>;

/// Errors the interface reacts to, rather than shows.
pub const LOCKED: &str = "locked";
pub const CANCELLED: &str = "cancelled";
/// The device has no password or passcode, or no Secure Enclave.
pub const NO_PASSCODE: &str = "no-passcode";
pub const WRONG_CODE: &str = "wrong-code";

pub fn random_key() -> Key {
    Zeroizing::new(XChaCha20Poly1305::generate_key(&mut OsRng).into())
}

/// `place` ties the data to where it belongs, so sealed data cannot be swapped between notes.
pub fn seal(key: &Key, place: &str, data: &[u8]) -> Result<Vec<u8>> {
    let nonce = XChaCha20Poly1305::generate_nonce(&mut OsRng);
    let sealed = XChaCha20Poly1305::new(key.as_slice().into())
        .encrypt(&nonce, Payload { msg: data, aad: place.as_bytes() })
        .map_err(|_| "Encryption failed")?;
    Ok([nonce.as_slice(), &sealed].concat())
}

pub fn open(key: &Key, place: &str, sealed: &[u8]) -> Result<Vec<u8>> {
    if sealed.len() < 24 {
        return Err("Damaged encrypted data".into());
    }
    let (nonce, data) = sealed.split_at(24);
    XChaCha20Poly1305::new(key.as_slice().into())
        .decrypt(XNonce::from_slice(nonce), Payload { msg: data, aad: place.as_bytes() })
        .map_err(|_| "Damaged encrypted data".into())
}

/// Digits and letters that are hard to confuse in handwriting.
const LETTERS: &[u8; 32] = b"0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/// 32 random characters (160 bits), in groups of four.
pub fn new_code() -> Zeroizing<String> {
    let bytes = random_key();
    let chars: Vec<char> = bytes.iter().map(|b| LETTERS[(b & 31) as usize] as char).collect();
    Zeroizing::new(chars.chunks(4).map(|c| c.iter().collect::<String>()).collect::<Vec<_>>().join("-"))
}

/// The key behind a recovery code. Case, spaces and look-alike letters do not matter.
fn code_key(code: &str) -> Key {
    let clean: Zeroizing<String> = Zeroizing::new(
        code.to_uppercase()
            .chars()
            .map(|c| match c {
                'O' => '0',
                'I' | 'L' => '1',
                c => c,
            })
            .filter(|c| c.is_ascii_alphanumeric())
            .collect(),
    );
    let mut key = Key::default();
    // The code is fully random, so it needs no slow password hashing.
    hkdf::Hkdf::<sha2::Sha256>::new(None, clean.as_bytes()).expand(b"ptakim recovery v1", key.as_mut_slice()).expect("valid length");
    key
}

pub fn wrap_with_code(key: &Key, code: &str) -> Result<Vec<u8>> {
    seal(&code_key(code), "recovery", key.as_slice())
}

pub fn unwrap_with_code(wrapped: &[u8], code: &str) -> Result<Key> {
    let bytes = Zeroizing::new(open(&code_key(code), "recovery", wrapped).map_err(|_| WRONG_CODE)?);
    Ok(Zeroizing::new(bytes.as_slice().try_into().map_err(|_| WRONG_CODE)?))
}

#[cfg(any(target_os = "macos", target_os = "ios"))]
pub mod enclave {
    use super::*;
    use std::ffi::{c_char, CString};

    extern "C" {
        fn enclave_wrap(key: *const u8, ask_user: bool, out: *mut u8, capacity: isize) -> isize;
        fn enclave_unwrap(data: *const u8, length: isize, reason: *const c_char, interactive: bool, out: *mut u8) -> i32;
    }

    pub fn wrap(key: &Key, ask_user: bool) -> Result<Vec<u8>> {
        let mut out = vec![0u8; 4096];
        let n = unsafe { enclave_wrap(key.as_ptr(), ask_user, out.as_mut_ptr(), out.len() as isize) };
        if n <= 0 {
            return Err(NO_PASSCODE.into());
        }
        out.truncate(n as usize);
        Ok(out)
    }

    /// Waits for the user to answer the system prompt.
    pub fn unwrap(wrapped: &[u8], reason: &str, interactive: bool) -> Result<Key> {
        let reason = CString::new(reason).map_err(|e| e.to_string())?;
        let mut key = Key::default();
        match unsafe { enclave_unwrap(wrapped.as_ptr(), wrapped.len() as isize, reason.as_ptr(), interactive, key.as_mut_ptr()) } {
            0 => Ok(key),
            1 => Err(CANCELLED.into()),
            _ => Err("This device can no longer open the secure folders. Use the recovery code.".into()),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sealed_data_opens_only_in_its_place_and_unchanged() {
        let key = random_key();
        let mut s = seal(&key, "a", "סוד".as_bytes()).unwrap();
        assert_eq!(open(&key, "a", &s).unwrap(), "סוד".as_bytes());
        assert!(open(&key, "b", &s).is_err());
        assert!(open(&random_key(), "a", &s).is_err());
        *s.last_mut().unwrap() ^= 1;
        assert!(open(&key, "a", &s).is_err());
        assert!(open(&key, "a", b"x").is_err());
    }

    #[test]
    fn recovery_code_forgives_typing_but_not_mistakes() {
        let (key, code) = (random_key(), new_code());
        assert_eq!(code.len(), 39);
        let wrapped = wrap_with_code(&key, &code).unwrap();
        let typed = code.to_lowercase().replace('-', " ").replace('0', "o").replace('1', "l");
        assert_eq!(unwrap_with_code(&wrapped, &typed).unwrap(), key);
        assert_eq!(unwrap_with_code(&wrapped, &new_code()).unwrap_err(), WRONG_CODE);
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn enclave_returns_the_key_and_refuses_without_the_user() {
        let key = random_key();
        let open = enclave::wrap(&key, false).unwrap();
        assert_eq!(enclave::unwrap(&open, "test", false).unwrap(), key);
        let guarded = enclave::wrap(&key, true).unwrap();
        assert_eq!(enclave::unwrap(&guarded, "test", false).unwrap_err(), CANCELLED);
        assert!(enclave::unwrap(&guarded[..40], "test", false).is_err());
    }
}
