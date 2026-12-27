import { createRoot } from "react-dom/client";
import App from "../src/ui/App";
import "../app/globals.css";
import "../app/mobile.css";
import "../app/hierarchy.css";
createRoot(document.getElementById("root")).render(<App />);
