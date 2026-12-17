// Light frosted-glass appearance theme for the chat room only.
// Presentation-only CSS: no storage, chat history, memory or send logic is touched.
// The chat list and moments keep the previous dark theme.
export const LIGHT_CHAT_THEME_CSS = `
/* ── Chat room · backdrop and header ── */
.chat-app.chat-app .chat-room-wrapper.chat-room-wrapper {
  color: #252a32 !important;
}
/* A real session/global wallpaper is set inline by chat-room.tsx. Leave that
   background alone so it shows through the glass; only draw a light fallback
   when the chat has no wallpaper at all. */
.chat-app.chat-app .chat-room-wrapper.chat-room-wrapper:not([data-has-bg-image]) {
  background-color: #dde1e8 !important;
  background-image:
    linear-gradient(135deg, rgba(255, 255, 255, 0.28) 0%, rgba(255, 255, 255, 0) 40%),
    radial-gradient(100% 66% at 16% 0%, rgba(255, 255, 255, 0.72) 0%, rgba(255, 255, 255, 0) 64%),
    radial-gradient(90% 64% at 100% 28%, rgba(150, 158, 173, 0.28) 0%, rgba(150, 158, 173, 0) 68%),
    radial-gradient(95% 65% at 0% 100%, rgba(155, 162, 176, 0.24) 0%, rgba(155, 162, 176, 0) 70%),
    linear-gradient(160deg, #e4e7ed 0%, #d0d5de 50%, #bec4ce 100%) !important;
  background-size: cover !important;
  background-position: center !important;
  background-repeat: no-repeat !important;
}
.chat-app.chat-app .chat-room-wrapper.chat-room-wrapper > .page-header {
  background: rgba(222, 226, 233, 0.28) !important;
  -webkit-backdrop-filter: blur(8px) !important;
  backdrop-filter: blur(8px) !important;
  border-bottom: 1px solid rgba(255, 255, 255, 0.45) !important;
  box-shadow: none !important;
}
.chat-app.chat-app .chat-room-wrapper.chat-room-wrapper .page-title,
.chat-app.chat-app .chat-room-wrapper.chat-room-wrapper .page-header .ts-16,
.chat-app.chat-app .chat-room-wrapper.chat-room-wrapper .page-header .ts-28 {
  color: #232830 !important;
  font-weight: 600 !important;
  letter-spacing: 0.01em !important;
  text-shadow: none !important;
}
.chat-app.chat-app .chat-room-wrapper.chat-room-wrapper .page-back-btn {
  color: rgba(45, 49, 57, 0.78) !important;
  text-shadow: none !important;
}
.chat-app.chat-app .chat-room-wrapper.chat-room-wrapper .chat-typing-indicator,
.chat-app.chat-app .chat-room-wrapper.chat-room-wrapper .chat-typing-dots i {
  color: rgba(61, 66, 76, 0.72) !important;
  background-color: rgba(61, 66, 76, 0.62) !important;
}

/* ── Message list ── */
.chat-app.chat-app .chat-room-wrapper.chat-room-wrapper > .page-body.chat-room-main-pane {
  padding-left: 14px !important;
  padding-right: 14px !important;
  padding-bottom: calc(18px + max(10px, env(safe-area-inset-bottom, 0px))) !important;
  background: transparent !important;
  color: #2a2f38 !important;
}
.chat-app.chat-app .chat-room-wrapper.chat-room-wrapper .chat-room-main-pane > div.flex.flex-col.gap-4 {
  gap: 12px !important;
}
.chat-app.chat-app .chat-room-wrapper.chat-room-wrapper .chat-msg-wrapper,
.chat-app.chat-app .chat-room-wrapper.chat-room-wrapper .chat-msg-wrapper[data-consecutive] {
  margin-top: 0 !important;
  padding-top: 0 !important;
  gap: 8px !important;
}
.chat-app.chat-app .chat-room-wrapper.chat-room-wrapper .chat-msg-content-wrap {
  max-width: 76% !important;
}
.chat-app.chat-app .chat-room-wrapper.chat-room-wrapper .chat-msg-avatar,
.chat-app.chat-app .chat-room-wrapper.chat-room-wrapper .chat-msg-avatar > div,
.chat-app.chat-app .chat-room-wrapper.chat-room-wrapper .chat-msg-avatar img {
  border-radius: 50% !important;
}
.chat-app.chat-app .chat-room-wrapper.chat-room-wrapper .chat-msg-avatar > div,
.chat-app.chat-app .chat-room-wrapper.chat-room-wrapper .chat-msg-avatar[class*="rounded-[20px]"] {
  background: rgba(255, 255, 255, 0.16) !important;
  border: 1px solid rgba(255, 255, 255, 0.55) !important;
  box-shadow: none !important;
}
.chat-app.chat-app .chat-room-wrapper.chat-room-wrapper .chat-msg-avatar svg,
.chat-app.chat-app .chat-room-wrapper.chat-room-wrapper .chat-msg-avatar svg * {
  color: #3f4654 !important;
  stroke: #3f4654 !important;
}

/* ── Bubbles: same glass material, radius and spacing for single and consecutive messages ── */
.chat-app.chat-app .chat-room-wrapper.chat-room-wrapper .chat-msg-content-wrap > .chat-bubble-role-user,
.chat-app.chat-app .chat-room-wrapper.chat-room-wrapper .chat-msg-content-wrap > .chat-bubble-role-assistant {
  border-radius: 18px !important;
  border-style: solid !important;
  border-width: 1px !important;
  padding: 9px 13px !important;
  font-size: calc(13.5px * var(--app-text-scale, 1)) !important;
  line-height: 1.55 !important;
  letter-spacing: 0.01em !important;
  text-shadow: none !important;
  box-shadow: none !important;
  -webkit-backdrop-filter: blur(5px) !important;
  backdrop-filter: blur(5px) !important;
  overflow-wrap: anywhere;
}
.chat-app.chat-app .chat-room-wrapper.chat-room-wrapper .chat-msg-content-wrap > .chat-bubble-role-user {
  background: linear-gradient(135deg, rgba(211, 218, 228, 0.40) 0%, rgba(191, 199, 212, 0.30) 100%) !important;
  color: #232830 !important;
  border-color: rgba(255, 255, 255, 0.58) !important;
}
.chat-app.chat-app .chat-room-wrapper.chat-room-wrapper .chat-msg-content-wrap > .chat-bubble-role-assistant {
  background: linear-gradient(135deg, rgba(190, 197, 208, 0.38) 0%, rgba(168, 176, 190, 0.30) 100%) !important;
  color: #272c34 !important;
  border-color: rgba(255, 255, 255, 0.48) !important;
}
.chat-app.chat-app .chat-room-wrapper.chat-room-wrapper .chat-bubble-role-user .chat-markdown,
.chat-app.chat-app .chat-room-wrapper.chat-room-wrapper .chat-bubble-role-user .chat-markdown :is(p, span, div, li, strong, em, blockquote, h1, h2, h3, h4, h5, h6, td, th) {
  color: #232830 !important;
}
.chat-app.chat-app .chat-room-wrapper.chat-room-wrapper .chat-bubble-role-assistant .chat-markdown,
.chat-app.chat-app .chat-room-wrapper.chat-room-wrapper .chat-bubble-role-assistant .chat-markdown :is(p, span, div, li, strong, em, blockquote, h1, h2, h3, h4, h5, h6, td, th) {
  color: #272c34 !important;
}
.chat-app.chat-app .chat-room-wrapper.chat-room-wrapper .chat-bubble-role-user .chat-markdown-link {
  color: #3c5a78 !important;
}
.chat-app.chat-app .chat-room-wrapper.chat-room-wrapper .chat-bubble-role-assistant .chat-markdown-link {
  color: #3c5a78 !important;
}
/* Media/sticker bubbles keep their natural transparent shell. */
.chat-app.chat-app .chat-room-wrapper.chat-room-wrapper .chat-msg-content-wrap > .chat-bubble-role-user.rounded-none,
.chat-app.chat-app .chat-room-wrapper.chat-room-wrapper .chat-msg-content-wrap > .chat-bubble-role-assistant.rounded-none {
  background: transparent !important;
  border-color: transparent !important;
  padding: 0 !important;
  -webkit-backdrop-filter: none !important;
  backdrop-filter: none !important;
}
.chat-app.chat-app .chat-room-wrapper.chat-room-wrapper .chat-sys-msg {
  color: rgba(66, 71, 81, 0.66) !important;
  background: transparent !important;
  font-size: calc(11px * var(--app-text-scale, 1)) !important;
  font-weight: 400 !important;
  letter-spacing: 0.01em !important;
  text-shadow: none !important;
}
.chat-app.chat-app .chat-room-wrapper.chat-room-wrapper .chat-group-sender-name {
  color: rgba(55, 60, 69, 0.72) !important;
}
.chat-app.chat-app .chat-room-wrapper.chat-room-wrapper .chat-reasoning-trigger {
  background: rgba(205, 211, 221, 0.24) !important;
  border-color: rgba(255, 255, 255, 0.44) !important;
  color: rgba(49, 55, 66, 0.70) !important;
  box-shadow: none !important;
}

/* ── Floating bottom bar: one input + voice / plus / sticker / send ── */
.chat-app.chat-app .chat-room-wrapper.chat-room-wrapper .chat-input-bar {
  left: 10px !important;
  right: 10px !important;
  bottom: max(10px, env(safe-area-inset-bottom, 0px)) !important;
  padding: 7px 8px !important;
  background: rgba(205, 211, 221, 0.28) !important;
  -webkit-backdrop-filter: blur(10px) !important;
  backdrop-filter: blur(10px) !important;
  border: 1px solid rgba(255, 255, 255, 0.55) !important;
  border-radius: 24px !important;
  box-shadow: none !important;
  color: #2d323c !important;
}
.chat-app.chat-app .chat-room-wrapper.chat-room-wrapper .chat-input-bar .chat-input-textarea {
  min-height: 38px !important;
  max-height: 120px !important;
  width: 100% !important;
  padding: 8px 12px !important;
  margin: 0 !important;
  border: 1px solid rgba(255, 255, 255, 0.52) !important;
  border-radius: 19px !important;
  background: rgba(255, 255, 255, 0.20) !important;
  color: #262b34 !important;
  caret-color: #343c4a !important;
  font-size: calc(13.5px * var(--app-text-scale, 1)) !important;
  line-height: 20px !important;
  box-shadow: none !important;
  -webkit-backdrop-filter: blur(6px) !important;
  backdrop-filter: blur(6px) !important;
  resize: none !important;
}
.chat-app.chat-app .chat-room-wrapper.chat-room-wrapper .chat-input-bar .chat-input-textarea::placeholder {
  color: rgba(58, 64, 76, 0.46) !important;
}
.chat-app.chat-app .chat-room-wrapper.chat-room-wrapper .chat-input-bar .chat-input-actions button {
  color: #363c48 !important;
  box-shadow: none !important;
  text-shadow: none !important;
}

/*
 * Online input bar only: it always contains .chat-offline-toggle.
 * The offline input bar has different buttons, so it is deliberately left
 * on its original flex-column layout.
 */
.chat-app.chat-app .chat-room-wrapper.chat-room-wrapper .chat-input-bar:has(.chat-offline-toggle) {
  display: flex !important;
  flex-direction: row !important;
  flex-wrap: wrap !important;
  align-items: center !important;
  justify-content: flex-start !important;
  gap: 2px !important;
}
.chat-app.chat-app .chat-room-wrapper.chat-room-wrapper .chat-input-bar:has(.chat-offline-toggle) .chat-input-actions {
  display: contents !important;
}
.chat-app.chat-app .chat-room-wrapper.chat-room-wrapper .chat-input-bar:has(.chat-offline-toggle) .chat-input-textarea {
  flex: 1 1 0% !important;
  width: auto !important;
  min-width: 0 !important;
  height: 38px !important;
  order: 3 !important;
}
.chat-app.chat-app .chat-room-wrapper.chat-room-wrapper .chat-input-bar:has(.chat-offline-toggle) .chat-input-actions button {
  flex: 0 0 28px !important;
  width: 28px !important;
  min-width: 28px !important;
  height: 38px !important;
  padding: 0 !important;
  margin: 0 !important;
  border: 0 !important;
  border-radius: 50% !important;
  background: transparent !important;
  display: inline-flex !important;
  align-items: center !important;
  justify-content: center !important;
  font-size: 0 !important;
}
.chat-app.chat-app .chat-room-wrapper.chat-room-wrapper .chat-input-bar:has(.chat-offline-toggle) .chat-input-actions svg {
  width: 19px !important;
  height: 19px !important;
}
.chat-app.chat-app .chat-room-wrapper.chat-room-wrapper .chat-input-bar:has(.chat-offline-toggle) .chat-input-actions button:nth-child(1),
.chat-app.chat-app .chat-room-wrapper.chat-room-wrapper .chat-input-bar:has(.chat-offline-toggle) .chat-input-actions button:nth-child(3),
.chat-app.chat-app .chat-room-wrapper.chat-room-wrapper .chat-input-bar:has(.chat-offline-toggle) .chat-input-actions button:nth-child(7) {
  display: none !important;
}
.chat-app.chat-app .chat-room-wrapper.chat-room-wrapper .chat-input-bar:has(.chat-offline-toggle) .chat-input-actions button:nth-child(2) {
  order: 1 !important;
}
.chat-app.chat-app .chat-room-wrapper.chat-room-wrapper .chat-input-bar:has(.chat-offline-toggle) .chat-input-actions button:nth-child(5) {
  order: 2 !important;
}
.chat-app.chat-app .chat-room-wrapper.chat-room-wrapper .chat-input-bar:has(.chat-offline-toggle) .chat-input-actions button:nth-child(4) {
  order: 4 !important;
}
.chat-app.chat-app .chat-room-wrapper.chat-room-wrapper .chat-input-bar:has(.chat-offline-toggle) .chat-input-actions button:nth-child(6) {
  order: 5 !important;
  color: #2f3440 !important;
}

/* Panels stay inside the same glass card as full-width rows. */
.chat-app.chat-app .chat-room-wrapper.chat-room-wrapper .chat-input-bar > .chat-theater-mode-strip,
.chat-app.chat-app .chat-room-wrapper.chat-room-wrapper .chat-input-bar > .chat-quote-bar {
  order: 0 !important;
  flex: 0 0 100% !important;
  width: 100% !important;
  min-width: 0 !important;
  box-sizing: border-box !important;
}
.chat-app.chat-app .chat-room-wrapper.chat-room-wrapper .chat-input-bar > .chat-plus-menu,
.chat-app.chat-app .chat-room-wrapper.chat-room-wrapper .chat-input-bar > .chat-plugin-input-toolbar,
.chat-app.chat-app .chat-room-wrapper.chat-room-wrapper .chat-input-bar > .h-\\[220px\\] {
  order: 10 !important;
  flex: 0 0 100% !important;
  width: 100% !important;
  min-width: 0 !important;
  box-sizing: border-box !important;
}
.chat-app.chat-app .chat-room-wrapper.chat-room-wrapper .chat-input-bar > .chat-plugin-input-toolbar:empty {
  display: none !important;
}
.chat-app.chat-app .chat-room-wrapper.chat-room-wrapper .chat-input-bar .chat-quote-bar {
  border-bottom: 1px solid rgba(255, 255, 255, 0.36) !important;
  padding: 4px 4px 7px !important;
}
.chat-app.chat-app .chat-room-wrapper.chat-room-wrapper .chat-input-bar .chat-quote-bar > div {
  color: rgba(68, 73, 83, 0.72) !important;
}
.chat-app.chat-app .chat-room-wrapper.chat-room-wrapper .chat-input-bar .chat-quote-bar > button {
  color: rgba(61, 66, 76, 0.72) !important;
}
.chat-app.chat-app .chat-room-wrapper.chat-room-wrapper .chat-input-bar .chat-plus-menu {
  margin: 6px 0 0 !important;
  padding: 10px 12px !important;
  background: rgba(190, 197, 208, 0.26) !important;
  -webkit-backdrop-filter: blur(6px) !important;
  backdrop-filter: blur(6px) !important;
  border: 1px solid rgba(255, 255, 255, 0.46) !important;
  border-radius: 20px !important;
  box-shadow: none !important;
  max-height: 260px !important;
}
.chat-app.chat-app .chat-room-wrapper.chat-room-wrapper .chat-input-bar .chat-plus-menu-item {
  box-shadow: none !important;
  color: #373b44 !important;
}
.chat-app.chat-app .chat-room-wrapper.chat-room-wrapper .chat-input-bar .chat-plus-menu-item:active {
  background: rgba(255, 255, 255, 0.18) !important;
}
.chat-app.chat-app .chat-room-wrapper.chat-room-wrapper .chat-input-bar .chat-plus-icon-box,
.chat-app.chat-app .chat-room-wrapper.chat-room-wrapper .chat-input-bar .chat-plus-menu-item[data-active] .chat-plus-icon-box {
  background: rgba(255, 255, 255, 0.18) !important;
  border: 1px solid rgba(255, 255, 255, 0.44) !important;
  color: #343a46 !important;
  box-shadow: none !important;
}
.chat-app.chat-app .chat-room-wrapper.chat-room-wrapper .chat-input-bar .chat-plus-tool-label,
.chat-app.chat-app .chat-room-wrapper.chat-room-wrapper .chat-input-bar .chat-plus-menu-item[data-active] span {
  color: #383d47 !important;
  text-shadow: none !important;
}
.chat-app.chat-app .chat-room-wrapper.chat-room-wrapper .chat-input-bar > .h-\\[220px\\] {
  color: #343941 !important;
}
.chat-app.chat-app .chat-room-wrapper.chat-room-wrapper .chat-input-bar .emoji-category-pill {
  background: transparent !important;
  color: rgba(60, 65, 75, 0.66) !important;
  box-shadow: none !important;
}
.chat-app.chat-app .chat-room-wrapper.chat-room-wrapper .chat-input-bar .emoji-category-pill[data-active] {
  background: rgba(255, 255, 255, 0.62) !important;
  color: #2b2f37 !important;
}

/* ── Offline-mode history, shown only in the unusual offline state ── */
.chat-app.chat-app .chat-room-wrapper.chat-room-wrapper .chat-offline-empty,
.chat-app.chat-app .chat-room-wrapper.chat-room-wrapper .chat-offline-label,
.chat-app.chat-app .chat-room-wrapper.chat-room-wrapper .chat-offline-time {
  color: rgba(62, 67, 77, 0.70) !important;
}
.chat-app.chat-app .chat-room-wrapper.chat-room-wrapper .chat-offline-text {
  background: rgba(198, 205, 216, 0.34) !important;
  border: 1px solid rgba(255, 255, 255, 0.48) !important;
  color: #2a2f38 !important;
  box-shadow: none !important;
  -webkit-backdrop-filter: blur(5px) !important;
  backdrop-filter: blur(5px) !important;
}
`;
