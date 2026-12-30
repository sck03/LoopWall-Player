import React from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import RuntimeGate from "./RuntimeNotice";
import "./styles.css";
import "./workspace.css";
createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <RuntimeGate><App /></RuntimeGate>
  </React.StrictMode>,
);
