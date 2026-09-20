import { WebSocketManager } from "../src/connection/websocket-manager.js";

async function runConnectionTest() {
  const targetUrl = process.argv[2] || process.env.ACP_WS_URL || "ws://localhost:3003/message";

  console.log(`\n🔍 Iniciando teste de conexão ACP`);
  console.log(`📍 Alvo: ${targetUrl}\n`);

  const states: string[] = [];
  let errorReceived: Error | null = null;

  const startTime = Date.now();

  const manager = new WebSocketManager({
    url: targetUrl,
    reconnectAttempts: 1,
    reconnectDelay: 500,
    onConnectionStateChange: (state) => {
      states.push(state.status);
      console.log(`[Status] -> ${state.status}${state.error ? ` (erro: ${state.error})` : ""}`);
    },
    onError: (err) => {
      errorReceived = err;
      console.error(`[Erro]`, err.message);
    },
  });

  try {
    console.log("⏳ Conectando...");
    const streams = await manager.connect();
    const connectDuration = Date.now() - startTime;

    console.log(`\n✅ Conectado com sucesso em ${connectDuration}ms!`);
    console.log(`📊 Estado atual: ${manager.getConnectionState()}`);
    console.log(
      `🌊 Streams disponíveis: readable=${Boolean(streams.readable)}, writable=${Boolean(streams.writable)}`,
    );

    console.log("⏳ Desconectando...");
    manager.disconnect();
    console.log(`🛑 Desconectado com sucesso! Estado final: ${manager.getConnectionState()}\n`);
    console.log(`Histórico de estados: ${states.join(" -> ")}`);
    process.exit(0);
  } catch (err) {
    const totalDuration = Date.now() - startTime;
    console.error(`\n❌ Falha no teste de conexão após ${totalDuration}ms:`, err);
    if (errorReceived) {
      console.error("Detalhes do erro:", errorReceived);
    }
    process.exit(1);
  }
}

runConnectionTest();
