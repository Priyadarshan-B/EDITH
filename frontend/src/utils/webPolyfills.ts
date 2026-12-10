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
        background-color: #08080E;
        color: #ECEBFA;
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
        background: #08080E;
      }
      ::-webkit-scrollbar-thumb {
        background: rgba(139, 123, 255, 0.28);
        border-radius: 999px;
      }
      ::-webkit-scrollbar-thumb:hover {
        background: rgba(139, 123, 255, 0.6);
      }
    `;
    doc.head.appendChild(style);
  }
}
