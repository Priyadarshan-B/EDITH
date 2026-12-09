if (typeof (globalThis as any)._WORKLET === 'undefined') {
  (globalThis as any)._WORKLET = false;
}

const doc = (globalThis as any).document;
if (doc) {
  const styleId = 'edith-web-dark-theme';
  if (!doc.getElementById(styleId)) {
    const style = doc.createElement('style');
    style.id = styleId;
    style.textContent = `
      html, body, #root {
        background-color: #080B0F;
        color: #F1F5F9;
        height: 100%;
        margin: 0;
        padding: 0;
        -webkit-font-smoothing: antialiased;
        color-scheme: dark;
      }
      ::-webkit-scrollbar {
        width: 6px;
        height: 6px;
      }
      ::-webkit-scrollbar-track {
        background: #080B0F;
      }
      ::-webkit-scrollbar-thumb {
        background: rgba(45, 212, 191, 0.25);
        border-radius: 999px;
      }
      ::-webkit-scrollbar-thumb:hover {
        background: rgba(45, 212, 191, 0.55);
      }
    `;
    doc.head.appendChild(style);
  }
}
