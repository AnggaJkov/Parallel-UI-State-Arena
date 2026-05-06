import { mountArena } from "./ui/renderer.js";

const root = document.querySelector("#app");

if (!root) {
  throw new Error("Missing app root");
}

mountArena(root);
