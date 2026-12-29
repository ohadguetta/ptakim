use std::path::Path;
use std::process::Command;

fn output(cmd: &str, args: &[&str]) -> String {
    let out = Command::new(cmd).args(args).output().unwrap_or_else(|e| panic!("{cmd}: {e}"));
    assert!(out.status.success(), "{cmd} failed: {}", String::from_utf8_lossy(&out.stderr));
    String::from_utf8(out.stdout).unwrap().trim().to_string()
}

fn main() {
    println!("cargo:rerun-if-changed=swift");
    let os = std::env::var("CARGO_CFG_TARGET_OS").unwrap();
    if os == "macos" || os == "ios" {
        let dir = std::env::var("OUT_DIR").unwrap();
        let target = std::env::var("TARGET").unwrap();
        let arch = std::env::var("CARGO_CFG_TARGET_ARCH").unwrap().replace("aarch64", "arm64");
        let (sdk, triple) = match os.as_str() {
            "macos" => ("macosx", format!("{arch}-apple-macos13.0")),
            _ if target.ends_with("-sim") || arch == "x86_64" => ("iphonesimulator", format!("{arch}-apple-ios16.0-simulator")),
            _ => ("iphoneos", format!("{arch}-apple-ios16.0")),
        };
        let lib = format!("{dir}/libenclave.a");
        let mut args = vec!["--sdk", sdk, "swiftc", "-emit-library", "-static", "-parse-as-library", "-O", "-module-name", "Enclave", "-target",
            &triple, "-o", &lib, "swift/enclave.swift"];
        if os == "ios" {
            args.push("swift/phone.swift");
        }
        output("xcrun", &args);
        let swiftc = output("xcrun", &["--find", "swiftc"]);
        let toolchain = Path::new(&swiftc).parent().unwrap().parent().unwrap().join("lib/swift").join(sdk);
        println!("cargo:rustc-link-search=native={dir}");
        println!("cargo:rustc-link-search=native={}", toolchain.display());
        println!("cargo:rustc-link-search=native={}/usr/lib/swift", output("xcrun", &["--sdk", sdk, "--show-sdk-path"]));
        // The Swift runtime is part of the system.
        println!("cargo:rustc-link-arg=-Wl,-rpath,/usr/lib/swift");
        println!("cargo:rustc-link-lib=static=enclave");
        for f in ["CryptoKit", "LocalAuthentication", "Security", "Foundation"] {
            println!("cargo:rustc-link-lib=framework={f}");
        }
        if os == "ios" {
            println!("cargo:rustc-link-lib=framework=UIKit");
        }
    }
    tauri_build::build()
}
