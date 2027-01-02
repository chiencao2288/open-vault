//! Open Vault desktop binary entrypoint.
//!
//! Delegates CLI argument handling and GUI startup to [`vaultshell_lib::run_from_cli`].

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    std::process::exit(vaultshell_lib::run_from_cli());
}
