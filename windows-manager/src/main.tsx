import React from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import RuntimeGate from "./RuntimeNotice";
import "./styles.css";
import "./workspace.css";
import "./features/editor/editor.css";
import "./features/tasks/tasks.css";
import "./features/assets/assets.css";
import "./features/schedule/schedule.css";
import "./features/deployment/publish.css";
import "./features/files/files.css";
createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <RuntimeGate>
      <App />
    </RuntimeGate>
  </React.StrictMode>,
);
