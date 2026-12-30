import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { UIStore } from "./core/uiStore";
import App from "./ui/App";
import "./ui/styles.css";

const root = document.getElementById("root");
if (!root) throw new Error("Root element #root was not found.");

document.documentElement.dataset.theme = new UIStore().get().dark ? "dark" : "light";

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
