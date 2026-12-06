use std::{env, fs, path::{Path, PathBuf}, process::Stdio};

use anyhow::{Context, Result, anyhow, bail};
use base64::{
    Engine as _,
    engine::general_purpose::{STANDARD as BASE64, URL_SAFE_NO_PAD},
};
use ring::{
    aead::{Aad, CHACHA20_POLY1305, LessSafeKey, NONCE_LEN, Nonce, UnboundKey},
    digest::{SHA256, digest},
    rand::{SecureRandom, SystemRandom},
};

#[derive(Clone)]
pub struct MasterKey {
    pub version: i64,
    key: [u8; 32],
}

impl MasterKey {
    #[cfg(test)]
    pub fn from_bytes(version: i64, key: [u8; 32]) -> Self {
        Self { version, key }
    }

    /// Memuat master key dari systemd `LoadCredential` (`CREDENTIALS_DIRECTORY/blanchealth_master_key`)
    /// atau fallback ke env `BLANCHEALTH_MASTER_KEY` (base64 32-byte / hex 64-char).
    pub fn load_optional() -> Result<Option<Self>> {
        let raw = if let Ok(dir) = env::var("CREDENTIALS_DIRECTORY") {
            let path = Path::new(&dir).join("blanchealth_master_key");
            if path.exists() {
                Some(fs::read_to_string(&path).with_context(|| {
                    format!("gagal membaca credential di {}", path.display())
                })?)
            } else {
                None
            }
        } else {
            None
        };

        let raw = match raw {
            Some(v) => Some(v),
            None => env::var("BLANCHEALTH_MASTER_KEY")
                .ok()
                .filter(|s| !s.trim().is_empty()),
        };

        let Some(raw) = raw else {
            return Ok(None);
        };
        let key = decode_key_32(raw.trim())?;
        let version = env::var("BLANCHEALTH_KEY_VERSION")
            .ok()
            .and_then(|v| v.trim().parse::<i64>().ok())
            .unwrap_or(1);
        Ok(Some(Self { version, key }))
    }

    fn aead_key(&self) -> Result<LessSafeKey> {
        let unbound = UnboundKey::new(&CHACHA20_POLY1305, &self.key)
            .map_err(|_| anyhow!("master key tidak valid"))?;
        Ok(LessSafeKey::new(unbound))
    }

    pub fn encrypt(&self, plaintext: &str, aad: &str) -> Result<(Vec<u8>, Vec<u8>)> {
        let mut nonce_bytes = [0_u8; NONCE_LEN];
        SystemRandom::new()
            .fill(&mut nonce_bytes)
            .map_err(|_| anyhow!("gagal menghasilkan nonce acak"))?;
        let nonce = Nonce::assume_unique_for_key(nonce_bytes);
        let mut in_out = plaintext.as_bytes().to_vec();
        self.aead_key()?
            .seal_in_place_append_tag(nonce, Aad::from(aad.as_bytes()), &mut in_out)
            .map_err(|_| anyhow!("AEAD encryption gagal"))?;
        Ok((in_out, nonce_bytes.to_vec()))
    }

    pub fn decrypt(&self, ciphertext: &[u8], nonce: &[u8], aad: &str) -> Result<String> {
        let nonce_arr: [u8; NONCE_LEN] = nonce
            .try_into()
            .map_err(|_| anyhow!("panjang nonce ChaCha20 tidak valid: {}", nonce.len()))?;
        let nonce = Nonce::assume_unique_for_key(nonce_arr);
        let mut in_out = ciphertext.to_vec();
        let pt = self
            .aead_key()?
            .open_in_place(nonce, Aad::from(aad.as_bytes()), &mut in_out)
            .map_err(|_| anyhow!("AEAD decryption gagal (key/AAD tidak cocok)"))?;
        String::from_utf8(pt.to_vec()).context("plaintext token bukan UTF-8 valid")
    }
}

fn decode_key_32(s: &str) -> Result<[u8; 32]> {
    if s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit()) {
        let mut out = [0_u8; 32];
        for i in 0..32 {
            out[i] = u8::from_str_radix(&s[i * 2..i * 2 + 2], 16)
                .context("hex master key tidak valid")?;
        }
        return Ok(out);
    }
    let bytes = BASE64
        .decode(s)
        .context("BLANCHEALTH_MASTER_KEY harus base64 (32 byte) atau hex (64 karakter)")?;
    if bytes.len() != 32 {
        bail!("panjang master key harus 32 byte, ditemukan {}", bytes.len());
    }
    let mut out = [0_u8; 32];
    out.copy_from_slice(&bytes);
    Ok(out)
}

/// Menghasilkan pasangan PKCE `(code_verifier, code_challenge)` dengan S256.
pub fn generate_pkce_pair() -> Result<(String, String)> {
    let mut bytes = [0_u8; 32];
    SystemRandom::new()
        .fill(&mut bytes)
        .map_err(|_| anyhow!("gagal membuat PKCE verifier"))?;
    let verifier = URL_SAFE_NO_PAD.encode(bytes);
    let hash = digest(&SHA256, verifier.as_bytes());
    let challenge = URL_SAFE_NO_PAD.encode(hash.as_ref());
    Ok((verifier, challenge))
}

/// Kunci privat asimetris RSA-OAEP-SHA256 (hanya ada di VPS) untuk mendekripsi
/// secret yang dienkripsi browser dengan WebCrypto `RSA-OAEP`.
#[derive(Clone)]
pub struct AsymmetricPrivateKey {
    #[allow(dead_code)]
    pub version: i64,
    key_path: PathBuf,
}

impl AsymmetricPrivateKey {
    #[cfg(test)]
    #[allow(dead_code)]
    pub fn from_path(version: i64, key_path: PathBuf) -> Self {
        Self { version, key_path }
    }

    pub fn load_optional() -> Result<Option<Self>> {
        let key_path = if let Ok(dir) = env::var("CREDENTIALS_DIRECTORY") {
            let p = Path::new(&dir).join("blanchealth_asymmetric_key.pem");
            if p.exists() { Some(p) } else { None }
        } else {
            None
        }
        .or_else(|| {
            env::var("BLANCHEALTH_ASYMMETRIC_PRIVATE_KEY_PATH")
                .ok()
                .map(|s| s.trim().to_owned())
                .filter(|s| !s.is_empty())
                .map(PathBuf::from)
        });

        let Some(key_path) = key_path else {
            return Ok(None);
        };
        if !key_path.exists() {
            bail!("file asymmetric private key tidak ditemukan: {}", key_path.display());
        }
        let version = env::var("BLANCHEALTH_ASYMMETRIC_KEY_VERSION")
            .ok()
            .and_then(|v| v.trim().parse::<i64>().ok())
            .unwrap_or(1);
        Ok(Some(Self { version, key_path }))
    }

    pub fn unseal_b64(&self, ciphertext_b64: &str) -> Result<String> {
        use std::io::Write;
        let ct = BASE64
            .decode(ciphertext_b64.trim())
            .context("ciphertext base64 tidak valid")?;
        let mut child = std::process::Command::new("openssl")
            .args([
                "pkeyutl",
                "-decrypt",
                "-inkey",
                &self.key_path.to_string_lossy(),
                "-pkeyopt",
                "rsa_padding_mode:oaep",
                "-pkeyopt",
                "rsa_oaep_md:sha256",
            ])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .context("gagal menjalankan openssl pkeyutl")?;

        if let Some(mut stdin) = child.stdin.take() {
            stdin.write_all(&ct)?;
        }
        let out = child.wait_with_output()?;
        if !out.status.success() {
            let err = String::from_utf8_lossy(&out.stderr);
            bail!("dekripsi RSA-OAEP gagal: {err}");
        }
        String::from_utf8(out.stdout).context("secret hasil dekripsi bukan UTF-8 valid")
    }
}
