import { renderAcpDemo } from "./acp-demo.js";
import { renderNewioPeek } from "./components/newio/peek/peek-app.js";
import { DEPLOYMENT } from "./lib/deployment.js";
import { isPeekHash } from "./lib/newio/route.js";
import "./global.css";

// A Newio Peek window (#/newio/peek/<agentId>) is its own read-only app: it never mounts the
// demo, so it opens no agent connections. Everything else is the ACP client demo.
// A build without Newio (VITE_NEWIO=off) has no Peek windows either.
if (DEPLOYMENT.newio && isPeekHash(window.location.hash)) {
  renderNewioPeek();
} else {
  renderAcpDemo();
  console.log("use-acp demo loaded");
}
