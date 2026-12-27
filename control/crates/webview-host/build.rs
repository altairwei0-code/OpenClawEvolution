use std::env;
use std::path::PathBuf;
use std::process::Command;

fn main() {
    let target_os = env::var("CARGO_CFG_TARGET_OS").unwrap_or_default();
    if target_os != "windows" {
        return;
    }
    let manifest_dir = PathBuf::from(env::var("CARGO_MANIFEST_DIR").unwrap());
    let out_dir = PathBuf::from(env::var("OUT_DIR").unwrap());
    let rc_path = manifest_dir.join("assets").join("app.rc");
    println!("cargo:rerun-if-changed=assets/app.rc");
    println!("cargo:rerun-if-changed=assets/openclaw.ico");

    let host = env::var("HOST").unwrap_or_default();
    let target = env::var("TARGET").unwrap_or_default();
    let out_obj = out_dir.join("app_icon.res.o");
    drop(std::fs::remove_file(&out_obj));

    let status = if host == target {
        let rc = env::var("RC").unwrap_or_else(|_| "rc.exe".to_string());
        Command::new(rc)
            .arg("/nologo")
            .arg("/fo")
            .arg(&out_obj)
            .arg(&rc_path)
            .status()
    } else {
        let target_arch = if target.starts_with("x86_64") {
            "pe-x86-64"
        } else if target.starts_with("aarch64") {
            "pe-aarch64"
        } else {
            "pe-i386"
        };
        Command::new("x86_64-w64-mingw32-windres")
            .arg(format!("--target={target_arch}"))
            .arg("-O")
            .arg("coff")
            .arg("-i")
            .arg(&rc_path)
            .arg("-o")
            .arg(&out_obj)
            .status()
    };

    match status {
        Ok(s) if s.success() && out_obj.is_file() => {
            println!("cargo:rustc-link-arg={}", out_obj.display());
        }
        Ok(s) => {
            println!("cargo:warning=icon resource compile failed (status {s}); exe will have no embedded icon");
        }
        Err(err) => {
            println!("cargo:warning=icon resource compiler unavailable ({err}); exe will have no embedded icon");
        }
    }
}
