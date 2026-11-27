import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
// Fonts are bundled with the app (no internet needed): Plus Jakarta Sans for text, JetBrains Mono for codes and IDs.
import "@fontsource-variable/plus-jakarta-sans";
import "@fontsource-variable/jetbrains-mono";
import App from "./App";
import { AuthProvider } from "./auth";
import { FeedbackProvider } from "./components/feedback";
import { installPointerFx } from "./fx";
import { ThemeProvider } from "./theme";
import "./index.css";

installPointerFx();

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <BrowserRouter>
      <ThemeProvider>
        <AuthProvider>
          <FeedbackProvider>
            <App />
          </FeedbackProvider>
        </AuthProvider>
      </ThemeProvider>
    </BrowserRouter>
  </React.StrictMode>,
);
