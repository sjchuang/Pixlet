// No console window behind the app in release builds.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

// Everything runs in the web view; the shell only opens the window.
fn main() {
    tauri::Builder::default()
        .run(tauri::generate_context!())
        .expect("Pixlet could not start");
}
