//! ⛔ THE STOP TX BUTTON AND ESC ARE A PRESS: the desktop's `halt_tx` command marks the halt as the
//! operator's own (`Engine::note_stop_tx_pressed`), so it also unkeys a radio Nexus did not key.
//! Asked through Tauri's own dispatch, as the screen asks it.

use tauri::ipc::{CallbackFn, InvokeBody};

#[test]
fn the_stop_tx_button_is_a_press_of_stop_tx() {
    let engine: crate::SharedEngine = std::sync::Arc::new(std::sync::Mutex::new(
        tempo_app::engine::Engine::new("W9XYZ", "EN52", 0),
    ));
    let app = tauri::test::mock_builder()
        .manage(engine.clone())
        .invoke_handler(tauri::generate_handler![crate::halt_tx])
        .build(tauri::test::mock_context(tauri::test::noop_assets()))
        .expect("a mock app");
    let main = tauri::WebviewWindowBuilder::new(&app, "main", Default::default())
        .build()
        .expect("a main window");
    assert!(!crate::engine_lock(&engine).take_stop_tx_pressed());
    tauri::test::get_ipc_response(
        &main,
        tauri::webview::InvokeRequest {
            cmd: "halt_tx".into(),
            callback: CallbackFn(0),
            error: CallbackFn(1),
            url: "tauri://localhost".parse().unwrap(),
            body: InvokeBody::Json(serde_json::json!({ "page": "p", "nth": 1 })),
            headers: Default::default(),
            invoke_key: app.invoke_key().to_string(),
        },
    )
    .expect("the command ran");
    let mut e = crate::engine_lock(&engine);
    assert!(e.stop_tx_pending(), "CONTROL: it halted");
    assert!(e.take_stop_tx_pressed(), "the button's halt is a press");
}
