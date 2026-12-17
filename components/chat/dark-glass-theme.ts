// Dark frosted liquid-glass appearance theme.
// Presentation-only CSS: no storage, chat history or memory logic is touched.
export const DARK_GLASS_THEME_CSS = `
.chat-app.chat-app {
  --c-header-bg: rgba(16, 17, 20, 0.72) !important;
  --c-page-body-bg: #0e0f12 !important;
  --c-card: rgba(255, 255, 255, 0.075) !important;
  --c-card-border: rgba(255, 255, 255, 0.14) !important;
  --c-panel: rgba(25, 26, 30, 0.92) !important;
  --c-panel-border: rgba(255, 255, 255, 0.14) !important;
  --c-text-title: #f1f2f4 !important;
  --c-text: #b7bbc3 !important;
  --c-icon-active: #ffffff !important;
  --c-icon: #8f949e !important;
  --c-input: rgba(255, 255, 255, 0.08) !important;
  --c-input-border: rgba(255, 255, 255, 0.14) !important;
  --c-bubble-self: rgba(216, 227, 240, 0.92) !important;
  --c-bubble-other: rgba(48, 51, 58, 0.78) !important;
  --c-overlay: rgba(0, 0, 0, 0.56) !important;
  --c-action-blue: #c3d2e4 !important;
  --c-success: #8fd3b1 !important;
  --c-danger: #ef8f8f !important;
  color-scheme: dark !important;
  color: var(--c-text) !important;
  font-family: "SF Pro Text", "SF Pro Display", "Inter", "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans SC", sans-serif !important;
  font-weight: 400;
  -webkit-font-smoothing: antialiased;
  background:
    radial-gradient(115% 78% at 12% 0%, rgba(174, 187, 204, 0.20) 0%, rgba(174, 187, 204, 0) 58%),
    radial-gradient(95% 72% at 100% 100%, rgba(98, 110, 126, 0.15) 0%, rgba(98, 110, 126, 0) 60%),
    #0b0c0f !important;
}
.chat-app.chat-app,
.chat-app.chat-app * {
  font-family: "SF Pro Text", "SF Pro Display", "Inter", "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans SC", sans-serif !important;
  font-synthesis: none;
}
.chat-app.chat-app .chat-main-content,
.chat-app.chat-app .page-shell,
.chat-app.chat-app .page-body,
.chat-app.chat-app .chat-page,
.chat-app.chat-app .chat-room-layer {
  background: transparent !important;
  background-image: none !important;
}
.chat-app.chat-app .page-header {
  background: rgba(14, 15, 18, 0.58) !important;
  -webkit-backdrop-filter: blur(12px) saturate(115%) !important;
  backdrop-filter: blur(12px) saturate(115%) !important;
  border-bottom: 1px solid rgba(255, 255, 255, 0.07) !important;
  box-shadow: none !important;
}
.chat-app.chat-app .page-title,
.chat-app.chat-app .page-header .ts-16,
.chat-app.chat-app .page-header .ts-28 {
  color: #f3f4f6 !important;
  font-weight: 600 !important;
  letter-spacing: 0.01em !important;
}
.chat-app.chat-app .page-back-btn {
  color: rgba(238, 241, 245, 0.88) !important;
  text-shadow: none !important;
}

/* ── Chat list ── */
.chat-app.chat-app .chat-search-bar {
  height: 44px !important;
  background: rgba(255, 255, 255, 0.07) !important;
  border: 1px solid rgba(255, 255, 255, 0.12) !important;
  border-radius: 999px !important;
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.08) !important;
  -webkit-backdrop-filter: blur(10px) saturate(112%) !important;
  backdrop-filter: blur(10px) saturate(112%) !important;
}
.chat-app.chat-app .chat-search-bar input,
.chat-app.chat-app .chat-search-input {
  color: #eef0f3 !important;
  font-weight: 400 !important;
  letter-spacing: 0.01em !important;
}
.chat-app.chat-app .chat-search-input::placeholder {
  color: rgba(201, 207, 218, 0.48) !important;
}
.chat-app.chat-app .chat-list-tabs {
  background: transparent !important;
  border: 0 !important;
  gap: 8px !important;
  margin: 0 !important;
}
.chat-app.chat-app .chat-list-tab {
  flex: 1 1 0 !important;
  height: 38px !important;
  padding: 0 12px !important;
  border: 1px solid rgba(255, 255, 255, 0.10) !important;
  border-radius: 999px !important;
  background: rgba(255, 255, 255, 0.055) !important;
  color: rgba(224, 228, 236, 0.60) !important;
  font-size: calc(13px * var(--app-text-scale, 1)) !important;
  font-weight: 500 !important;
  letter-spacing: 0.02em !important;
  box-shadow: none !important;
}
.chat-app.chat-app .chat-list-tab.active {
  background: rgba(255, 255, 255, 0.18) !important;
  border-color: rgba(255, 255, 255, 0.28) !important;
  color: #ffffff !important;
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.18) !important;
}
.chat-app.chat-app .minimal-list-item {
  margin: 0 0 10px !important;
  padding: 13px 14px !important;
  min-height: 72px !important;
  border: 1px solid rgba(255, 255, 255, 0.12) !important;
  border-radius: 22px !important;
  background: linear-gradient(135deg, rgba(255, 255, 255, 0.105) 0%, rgba(255, 255, 255, 0.05) 100%) !important;
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.10) !important;
  -webkit-backdrop-filter: blur(10px) saturate(112%) !important;
  backdrop-filter: blur(10px) saturate(112%) !important;
  transition: background-color 0.15s ease, border-color 0.15s ease;
}
.chat-app.chat-app .minimal-list-item:active {
  background: rgba(255, 255, 255, 0.14) !important;
  border-color: rgba(255, 255, 255, 0.22) !important;
}
.chat-app.chat-app .minimal-list-item.chat-pinned {
  border-color: rgba(255, 255, 255, 0.20) !important;
}
.chat-app.chat-app .minimal-avatar-wrapper {
  width: 46px !important;
  height: 46px !important;
  min-width: 46px !important;
  flex: 0 0 46px !important;
  border-radius: 50% !important;
  overflow: hidden !important;
  background: rgba(255, 255, 255, 0.09) !important;
  border: 1px solid rgba(255, 255, 255, 0.20) !important;
  box-shadow: none !important;
}
.chat-app.chat-app .minimal-avatar-wrapper img {
  border-radius: 50% !important;
}
.chat-app.chat-app .minimal-online-dot {
  border-color: #17181c !important;
  box-shadow: none !important;
}
.chat-app.chat-app .minimal-list-item .ts-16 {
  color: #f1f2f4 !important;
  font-weight: 500 !important;
  letter-spacing: 0.01em !important;
}
.chat-app.chat-app .minimal-list-item .ts-13 {
  color: rgba(214, 218, 226, 0.62) !important;
  opacity: 1 !important;
  font-weight: 400 !important;
}
.chat-app.chat-app .minimal-list-item .ts-12 {
  color: rgba(201, 207, 217, 0.48) !important;
  font-weight: 400 !important;
}

/* ── Floating bottom navigation ── */
.chat-app.chat-app .chat-tab-bar.chat-bottom-glass-bar {
  left: 12px !important;
  right: 12px !important;
  bottom: 10px !important;
  height: auto !important;
  min-height: 56px !important;
  padding: 0 6px !important;
  border: 1px solid rgba(255, 255, 255, 0.12) !important;
  border-radius: 26px !important;
  background: rgba(20, 21, 25, 0.74) !important;
  -webkit-backdrop-filter: blur(12px) saturate(115%) !important;
  backdrop-filter: blur(12px) saturate(115%) !important;
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.09) !important;
}
.chat-app.chat-app .chat-tab {
  color: rgba(202, 207, 216, 0.62) !important;
  font-weight: 400 !important;
}
.chat-app.chat-app .chat-tab.chat-tab-active {
  color: #ffffff !important;
}

/* ── Chat room ── */
/* Do not paint over the wrapper background here: the chat room may use the
   user's session/global background image through an inline style. The light
   chat-room theme below supplies its own fallback only when no image is set. */
.chat-app.chat-app .chat-room-wrapper {
  color: var(--c-text) !important;
}
.chat-app.chat-app .chat-room-wrapper > .page-header {
  background: rgba(14, 15, 18, 0.66) !important;
  -webkit-backdrop-filter: blur(12px) saturate(115%) !important;
  backdrop-filter: blur(12px) saturate(115%) !important;
  border-bottom: 1px solid rgba(255, 255, 255, 0.07) !important;
  box-shadow: none !important;
}
.chat-app.chat-app .chat-room-wrapper > .page-body.chat-room-main-pane {
  gap: 10px !important;
  background: transparent !important;
}
.chat-app.chat-app .chat-room-main-pane > div.flex.flex-col.gap-4 {
  gap: 10px !important;
}
.chat-app.chat-app .chat-msg-wrapper,
.chat-app.chat-app .chat-msg-wrapper[data-consecutive] {
  margin-top: 0 !important;
  padding-top: 0 !important;
  gap: 8px !important;
}
.chat-app.chat-app .chat-msg-avatar,
.chat-app.chat-app .chat-msg-avatar > div,
.chat-app.chat-app .chat-msg-avatar img {
  border-radius: 50% !important;
}
.chat-app.chat-app .chat-msg-avatar > div {
  border: 1px solid rgba(255, 255, 255, 0.16) !important;
  box-shadow: none !important;
}
.chat-app.chat-app .chat-msg-content-wrap {
  max-width: 76% !important;
}
.chat-app.chat-app .chat-room-wrapper .chat-msg-content-wrap > .chat-bubble-role-user,
.chat-app.chat-app .chat-room-wrapper .chat-msg-content-wrap > .chat-bubble-role-assistant {
  border-radius: 20px !important;
  border-style: solid !important;
  border-width: 1px !important;
  padding: 10px 14px !important;
  font-size: calc(13.5px * var(--app-text-scale, 1)) !important;
  line-height: 1.58 !important;
  letter-spacing: 0.01em !important;
  text-shadow: none !important;
  box-shadow: none !important;
  -webkit-backdrop-filter: blur(8px) saturate(112%) !important;
  backdrop-filter: blur(8px) saturate(112%) !important;
  overflow-wrap: anywhere;
}
.chat-app.chat-app .chat-room-wrapper .chat-msg-content-wrap > .chat-bubble-role-user {
  background: linear-gradient(135deg, rgba(228, 236, 246, 0.94) 0%, rgba(197, 211, 228, 0.86) 100%) !important;
  color: #17202b !important;
  border-color: rgba(255, 255, 255, 0.42) !important;
}
.chat-app.chat-app .chat-room-wrapper .chat-msg-content-wrap > .chat-bubble-role-assistant {
  background: linear-gradient(135deg, rgba(66, 70, 78, 0.80) 0%, rgba(38, 41, 47, 0.78) 100%) !important;
  color: #eceef1 !important;
  border-color: rgba(255, 255, 255, 0.13) !important;
}
.chat-app.chat-app .chat-bubble-role-user .chat-markdown,
.chat-app.chat-app .chat-bubble-role-user .chat-markdown :is(p, span, div, li, strong, em, blockquote, h1, h2, h3, h4, h5, h6, td, th) {
  color: #17202b !important;
}
.chat-app.chat-app .chat-bubble-role-assistant .chat-markdown,
.chat-app.chat-app .chat-bubble-role-assistant .chat-markdown :is(p, span, div, li, strong, em, blockquote, h1, h2, h3, h4, h5, h6, td, th) {
  color: #eceef1 !important;
}
.chat-app.chat-app .chat-bubble-role-user .chat-markdown-link {
  color: #2d4a68 !important;
}
.chat-app.chat-app .chat-bubble-role-assistant .chat-markdown-link {
  color: #cbd9ea !important;
}
.chat-app.chat-app .chat-room-wrapper .chat-sys-msg {
  color: rgba(201, 207, 217, 0.54) !important;
  background: transparent !important;
  font-size: calc(11px * var(--app-text-scale, 1)) !important;
  font-weight: 400 !important;
  letter-spacing: 0.01em !important;
}
.chat-app.chat-app .chat-room-wrapper .chat-input-bar {
  background: rgba(15, 16, 19, 0.68) !important;
  -webkit-backdrop-filter: blur(12px) saturate(115%) !important;
  backdrop-filter: blur(12px) saturate(115%) !important;
  border-top: 1px solid rgba(255, 255, 255, 0.08) !important;
  box-shadow: none !important;
}
.chat-app.chat-app .chat-room-wrapper .chat-input-textarea {
  background: rgba(255, 255, 255, 0.075) !important;
  border: 1px solid rgba(255, 255, 255, 0.13) !important;
  border-radius: 22px !important;
  color: #eef0f3 !important;
  caret-color: #c7d5e7 !important;
  box-shadow: none !important;
  -webkit-backdrop-filter: blur(8px) saturate(110%) !important;
  backdrop-filter: blur(8px) saturate(110%) !important;
}
.chat-app.chat-app .chat-room-wrapper .chat-input-textarea::placeholder {
  color: rgba(201, 207, 217, 0.42) !important;
}
.chat-app.chat-app .chat-room-wrapper .chat-input-actions button {
  color: rgba(219, 224, 232, 0.70) !important;
  box-shadow: none !important;
  text-shadow: none !important;
}

/* ── Moments ── */
.chat-app.chat-app .moments-feed-page {
  background: transparent !important;
}
.chat-app.chat-app .moments-feed-page > .page-body {
  background: transparent !important;
}
.chat-app.chat-app .moments-feed-page:not(.is-scrolled) .page-header {
  background: transparent !important;
  -webkit-backdrop-filter: none !important;
  backdrop-filter: none !important;
  border-bottom-color: transparent !important;
}
.chat-app.chat-app .moments-feed-page.is-scrolled .page-header {
  background: rgba(14, 15, 18, 0.64) !important;
  -webkit-backdrop-filter: blur(12px) saturate(115%) !important;
  backdrop-filter: blur(12px) saturate(115%) !important;
  border-bottom: 1px solid rgba(255, 255, 255, 0.07) !important;
}
.chat-app.chat-app .moments-feed-page:not(.is-scrolled) .page-title {
  opacity: 0 !important;
}
.chat-app.chat-app .feed-profile {
  z-index: 2;
}
.chat-app.chat-app .feed-profile-avatar {
  border-radius: 50% !important;
  border-color: rgba(255, 255, 255, 0.20) !important;
  background: rgba(255, 255, 255, 0.08) !important;
  box-shadow: none !important;
}
.chat-app.chat-app .feed-profile-name,
.chat-app.chat-app .feed-post-author-name {
  color: #f3f4f6 !important;
  font-weight: 600 !important;
  letter-spacing: 0.01em !important;
}
.chat-app.chat-app .feed-profile-signature,
.chat-app.chat-app .feed-profile-stats {
  color: rgba(203, 209, 219, 0.58) !important;
  font-weight: 400 !important;
}
.chat-app.chat-app .feed-post {
  width: auto !important;
  margin: 0 12px 14px !important;
  padding: 16px 14px !important;
  border: 1px solid rgba(255, 255, 255, 0.11) !important;
  border-radius: 22px !important;
  background: linear-gradient(140deg, rgba(255, 255, 255, 0.085) 0%, rgba(255, 255, 255, 0.04) 100%) !important;
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.07) !important;
  -webkit-backdrop-filter: blur(10px) saturate(112%) !important;
  backdrop-filter: blur(10px) saturate(112%) !important;
}
.chat-app.chat-app .feed-post-author-avatar,
.chat-app.chat-app .feed-comment-avatar,
.chat-app.chat-app .feed-default-avatar {
  border-radius: 50% !important;
}
.chat-app.chat-app .feed-post-author-avatar {
  border: 1px solid rgba(255, 255, 255, 0.16) !important;
  background: rgba(255, 255, 255, 0.08) !important;
}
.chat-app.chat-app .feed-post-content,
.chat-app.chat-app .feed-comment-body,
.chat-app.chat-app .feed-like-summary {
  color: #e8eaee !important;
  font-weight: 400 !important;
  text-shadow: none !important;
}
.chat-app.chat-app .feed-post-time,
.chat-app.chat-app .feed-comment-time,
.chat-app.chat-app .feed-post-location {
  color: rgba(194, 200, 211, 0.48) !important;
  font-weight: 400 !important;
  text-shadow: none !important;
}
.chat-app.chat-app .feed-comment-author {
  color: rgba(203, 209, 219, 0.66) !important;
  opacity: 1 !important;
  font-weight: 500 !important;
}
.chat-app.chat-app .feed-feedback-section {
  padding: 10px 12px !important;
  border: 1px solid rgba(255, 255, 255, 0.075) !important;
  border-radius: 16px !important;
  background: rgba(255, 255, 255, 0.045) !important;
  box-shadow: none !important;
  -webkit-backdrop-filter: blur(8px) saturate(110%) !important;
  backdrop-filter: blur(8px) saturate(110%) !important;
}
.chat-app.chat-app .feed-comment-avatar {
  background: rgba(255, 255, 255, 0.09) !important;
  border: 1px solid rgba(255, 255, 255, 0.16) !important;
}
.chat-app.chat-app .feed-post-like-btn,
.chat-app.chat-app .feed-post-comment-btn,
.chat-app.chat-app .feed-post-delete-btn,
.chat-app.chat-app .feed-comment-icon-button,
.chat-app.chat-app .feed-comment-reply-btn {
  color: rgba(214, 219, 227, 0.68) !important;
  filter: none !important;
  text-shadow: none !important;
}
.chat-app.chat-app .feed-post-like-btn.is-liked,
.chat-app.chat-app .feed-post-like-btn[data-liked] {
  color: #e8b4b4 !important;
}
.chat-app.chat-app .feed-comment-reply-target,
.chat-app.chat-app .feed-comment-reply-prefix,
.chat-app.chat-app .feed-comment-reply-colon {
  color: rgba(203, 209, 219, 0.58) !important;
  opacity: 1 !important;
}
.chat-app.chat-app .feed-comment-modal-layer {
  background: rgba(0, 0, 0, 0.52) !important;
  -webkit-backdrop-filter: blur(6px) !important;
  backdrop-filter: blur(6px) !important;
}
.chat-app.chat-app .feed-comment-modal-dialog {
  background: rgba(25, 26, 31, 0.94) !important;
  border: 1px solid rgba(255, 255, 255, 0.12) !important;
  border-radius: 20px !important;
  color: #eef0f3 !important;
  box-shadow: none !important;
  -webkit-backdrop-filter: blur(14px) saturate(112%) !important;
  backdrop-filter: blur(14px) saturate(112%) !important;
}
.chat-app.chat-app .feed-comment-modal-title {
  color: #f3f4f6 !important;
}
.chat-app.chat-app .feed-comment-modal-input {
  background: rgba(255, 255, 255, 0.07) !important;
  border: 1px solid rgba(255, 255, 255, 0.12) !important;
  border-radius: 18px !important;
  color: #eef0f3 !important;
}
.chat-app.chat-app .feed-comment-modal-send {
  background: rgba(222, 232, 243, 0.90) !important;
  color: #18202b !important;
}
`;
