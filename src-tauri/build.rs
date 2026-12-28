use std::path::Path;
use std::process::Command;

fn output(cmd: &str, args: &[&str]) -> String {
    let out = Command::new(cmd).args(args).output().unwrap_or_else(|e| panic!("{cmd}: {e}"));
    assert!(out.status.success(), "{cmd} failed: {}", String::from_utf8_lossy(&out.stderr));
    String::from_utf8(out.stdout).unwrap().trim().to_string()
}

fn main() {
    println!("cargo:rerun-if-changed=swift/enclave.swift");
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
        let dir = std::env::var("OUT_DIR").unwrap();
        let arch = std::env::var("CARGO_CFG_TARGET_ARCH").unwrap().replace("aarch64", "arm64");
        output("xcrun", &["swiftc", "-emit-library", "-static", "-parse-as-library", "-O", "-module-name", "Enclave", "-target",
            &format!("{arch}-apple-macos13.0"), "swift/enclave.swift", "-o", &format!("{dir}/libenclave.a")]);
        let swiftc = output("xcrun", &["--find", "swiftc"]);
        let toolchain = Path::new(&swiftc).parent().unwrap().parent().unwrap().join("lib/swift/macosx");
        println!("cargo:rustc-link-search=native={dir}");
        println!("cargo:rustc-link-search=native={}", toolchain.display());
        println!("cargo:rustc-link-search=native={}/usr/lib/swift", output("xcrun", &["--show-sdk-path"]));
        // The Swift runtime is part of macOS.
        println!("cargo:rustc-link-arg=-Wl,-rpath,/usr/lib/swift");
        println!("cargo:rustc-link-lib=static=enclave");
        for f in ["CryptoKit", "LocalAuthentication", "Security", "Foundation"] {
            println!("cargo:rustc-link-lib=framework={f}");
        }
    }
    tauri_build::build()
}
