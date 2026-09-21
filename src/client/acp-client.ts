import type {
  Agent,
  AuthenticateRequest,
  CancelNotification,
  Client,
  CloseSessionRequest,
  CloseSessionResponse,
  DeleteSessionRequest,
  DeleteSessionResponse,
  InitializeRequest,
  InitializeResponse,
  ListSessionsRequest,
  ListSessionsResponse,
  LoadSessionRequest,
  LoadSessionResponse,
  NewSessionRequest,
  NewSessionResponse,
  PromptRequest,
  PromptResponse,
  ReadTextFileRequest,
  ReadTextFileResponse,
  RequestPermissionRequest,
  RequestPermissionResponse,
  SessionNotification,
  SetSessionConfigOptionRequest,
  SetSessionConfigOptionResponse,
  SetSessionModeRequest,
  WriteTextFileRequest,
  WriteTextFileResponse,
} from "@agentclientprotocol/sdk";
import type { SessionId } from "../state/types.js";
import { Deferred } from "../utils/deferred.js";
import { JsonRpcError, JsonRpcErrorCodes } from "../utils/jsonrpc-error.js";
import type { IdentifiedPermissionRequest, PermissionRequestId, RpcErrorContext } from "./types.js";

export type { IdentifiedPermissionRequest, PermissionRequestId, RpcErrorContext };

export interface AcpClientOptions {
  onRequestPermission: (params: IdentifiedPermissionRequest) => void;
  onSessionNotification: (params: SessionNotification) => void;
  onRpcError?: (error: JsonRpcError) => void;
  readTextFile?: (params: ReadTextFileRequest) => Promise<ReadTextFileResponse>;
  writeTextFile?: (params: WriteTextFileRequest) => Promise<WriteTextFileResponse>;
}

export class AcpClient implements Client {
  public agent: Agent;
  private readonly options: AcpClientOptions;
  private readonly pendingPermissions = new Map<
    PermissionRequestId,
    Deferred<RequestPermissionResponse>
  >();

  constructor(agent: Agent, options: AcpClientOptions) {
    this.agent = agent;
    this.options = options;
  }

  async sessionUpdate(params: SessionNotification): Promise<void> {
    this.options.onSessionNotification(params);
  }

  async writeTextFile(params: WriteTextFileRequest): Promise<WriteTextFileResponse> {
    if (this.options.writeTextFile) {
      return this.options.writeTextFile(params);
    }
    throw new Error("Write text file handler not implemented");
  }

  async readTextFile(params: ReadTextFileRequest): Promise<ReadTextFileResponse> {
    if (this.options.readTextFile) {
      return this.options.readTextFile(params);
    }
    throw new Error("Read text file handler not implemented");
  }

  async requestPermission(params: RequestPermissionRequest): Promise<RequestPermissionResponse> {
    const permissionId: PermissionRequestId = `${Date.now()}-${Math.random()}`;
    const deferred = new Deferred<RequestPermissionResponse>();

    this.pendingPermissions.set(permissionId, deferred);
    this.options.onRequestPermission({ ...params, deferredId: permissionId });

    return deferred.promise;
  }

  resolvePermission(permissionId: PermissionRequestId, response: RequestPermissionResponse) {
    const deferred = this.pendingPermissions.get(permissionId);
    if (deferred) {
      this.pendingPermissions.delete(permissionId);
      deferred.resolve(response);
    }
  }

  rejectPermission(permissionId: PermissionRequestId, error: Error) {
    const deferred = this.pendingPermissions.get(permissionId);
    if (deferred) {
      this.pendingPermissions.delete(permissionId);
      deferred.reject(error);
    }
  }
}

type RequiredAgent = Required<Agent>;

type ListeningAgentCallbacks = {
  [K in keyof RequiredAgent as `on_${string & K}_response`]: RequiredAgent[K] extends (
    // biome-ignore lint/suspicious/noExplicitAny: any for typing
    ...args: any[]
  ) => infer R
    ? (response: Awaited<R>, request: Parameters<RequiredAgent[K]>[0]) => void
    : never;
} & {
  [K in keyof RequiredAgent as `on_${string & K}_start`]: RequiredAgent[K] extends (
    // biome-ignore lint/suspicious/noExplicitAny: any for typing
    ...args: any[]
  ) => unknown
    ? (request: Parameters<RequiredAgent[K]>[0]) => void
    : never;
} & {
  on_rpc_error?: (error: JsonRpcError, context: { method: string; sessionId?: SessionId }) => void;
};

/**
 * Try to extract JSON-RPC error from any error object
 */
function toJsonRpcError(error: unknown): JsonRpcError | null {
  if (error instanceof JsonRpcError) {
    return error;
  }

  if (error instanceof Error) {
    return new JsonRpcError({
      code: JsonRpcErrorCodes.INTERNAL_ERROR,
      message: error.message,
      data: error.stack,
    });
  }

  // Check if it's an error object with code, message, and optionally data
  if (
    error &&
    typeof error === "object" &&
    "code" in error &&
    "message" in error &&
    typeof (error as { code: unknown }).code === "number" &&
    typeof (error as { message: unknown }).message === "string"
  ) {
    const errorObj = error as Record<string, unknown>;
    return new JsonRpcError(
      {
        code: errorObj.code as number,
        message: errorObj.message as string,
        data: errorObj.data,
      },
      undefined,
    );
  }

  return null;
}

/**
 * Wraps the stable ACP methods with start/response callbacks. Agent methods may
 * return a plain value or a Promise (MaybePromise), so each call is normalized
 * with Promise.resolve before attaching error handling.
 */
export class ListeningAgent implements Agent {
  constructor(
    private readonly agent: Agent,
    private readonly callbacks: Partial<ListeningAgentCallbacks>,
  ) {}

  /**
   * Wraps an async agent call with JSON-RPC error handling
   */
  private handleCatchRpcError(methodName: string, params?: unknown) {
    return (error: unknown) => {
      // Try to extract JSON-RPC error
      const jsonRpcError = toJsonRpcError(error);
      if (jsonRpcError) {
        console.error(`[acp] JSON-RPC error in ${methodName}:`, jsonRpcError);
        const sessionId =
          params && typeof params === "object" && "sessionId" in params
            ? (params.sessionId as SessionId | undefined)
            : undefined;
        this.callbacks.on_rpc_error?.(jsonRpcError, { method: methodName, sessionId });
        throw jsonRpcError;
      }
      // Re-throw if not a JSON-RPC error
      throw error;
    };
  }

  async extMethod(
    method: string,
    params: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    if (this.agent.extMethod) {
      return this.agent.extMethod(method, params);
    }
    return {};
  }
  async extNotification(method: string, params: Record<string, unknown>): Promise<void> {
    if (this.agent.extNotification) {
      await this.agent.extNotification(method, params);
    }
  }

  async setSessionMode(params: SetSessionModeRequest) {
    this.callbacks.on_setSessionMode_start?.(params);
    const response = await Promise.resolve(this.agent.setSessionMode?.(params)).catch(
      this.handleCatchRpcError("setSessionMode", params),
    );
    this.callbacks.on_setSessionMode_response?.(response, params);
    return response;
  }

  async initialize(params: InitializeRequest): Promise<InitializeResponse> {
    this.callbacks.on_initialize_start?.(params);
    const response = await Promise.resolve(this.agent.initialize(params)).catch(
      this.handleCatchRpcError("initialize", params),
    );
    this.callbacks.on_initialize_response?.(response, params);
    return response;
  }

  async newSession(params: NewSessionRequest): Promise<NewSessionResponse> {
    this.callbacks.on_newSession_start?.(params);
    const response = await Promise.resolve(this.agent.newSession(params)).catch(
      this.handleCatchRpcError("newSession", params),
    );
    this.callbacks.on_newSession_response?.(response, params);
    return response;
  }

  // biome-ignore lint/suspicious/noConfusingVoidType: Matches Agent interface signature
  async loadSession(params: LoadSessionRequest): Promise<LoadSessionResponse | void> {
    this.callbacks.on_loadSession_start?.(params);
    if (this.agent.loadSession) {
      const response = await Promise.resolve(this.agent.loadSession(params)).catch(
        this.handleCatchRpcError("loadSession", params),
      );
      this.callbacks.on_loadSession_response?.(response, params);
      return response;
    }
    throw new Error("Agent does not support loadSession capability");
  }

  async listSessions(params: ListSessionsRequest): Promise<ListSessionsResponse> {
    this.callbacks.on_listSessions_start?.(params);
    if (this.agent.listSessions) {
      const response = await Promise.resolve(this.agent.listSessions(params)).catch(
        this.handleCatchRpcError("listSessions", params),
      );
      this.callbacks.on_listSessions_response?.(response, params);
      return response;
    }
    throw new Error("Agent does not support listSessions capability");
  }

  // biome-ignore lint/suspicious/noConfusingVoidType: Matches Agent interface signature
  async deleteSession(params: DeleteSessionRequest): Promise<DeleteSessionResponse | void> {
    this.callbacks.on_deleteSession_start?.(params);
    if (this.agent.deleteSession) {
      const response = await Promise.resolve(this.agent.deleteSession(params)).catch(
        this.handleCatchRpcError("deleteSession", params),
      );
      this.callbacks.on_deleteSession_response?.(response, params);
      return response;
    }
    throw new Error("Agent does not support deleteSession capability");
  }

  // biome-ignore lint/suspicious/noConfusingVoidType: Matches Agent interface signature
  async closeSession(params: CloseSessionRequest): Promise<CloseSessionResponse | void> {
    this.callbacks.on_closeSession_start?.(params);
    if (this.agent.closeSession) {
      const response = await Promise.resolve(this.agent.closeSession(params)).catch(
        this.handleCatchRpcError("closeSession", params),
      );
      this.callbacks.on_closeSession_response?.(response, params);
      return response;
    }
    throw new Error("Agent does not support closeSession capability");
  }

  async setSessionConfigOption(
    params: SetSessionConfigOptionRequest,
  ): Promise<SetSessionConfigOptionResponse> {
    this.callbacks.on_setSessionConfigOption_start?.(params);
    if (this.agent.setSessionConfigOption) {
      const response = await Promise.resolve(this.agent.setSessionConfigOption(params)).catch(
        this.handleCatchRpcError("setSessionConfigOption", params),
      );
      this.callbacks.on_setSessionConfigOption_response?.(response, params);
      return response;
    }
    throw new Error("Agent does not support setSessionConfigOption capability");
  }

  async authenticate(params: AuthenticateRequest): Promise<void> {
    this.callbacks.on_authenticate_start?.(params);
    await Promise.resolve(this.agent.authenticate(params)).catch(
      this.handleCatchRpcError("authenticate", params),
    );
    this.callbacks.on_authenticate_response?.(undefined, params);
  }

  async prompt(params: PromptRequest): Promise<PromptResponse> {
    this.callbacks.on_prompt_start?.(params);
    const response = await Promise.resolve(this.agent.prompt(params)).catch(
      this.handleCatchRpcError("prompt", params),
    );
    this.callbacks.on_prompt_response?.(response, params);
    return response;
  }

  async cancel(params: CancelNotification): Promise<void> {
    this.callbacks.on_cancel_start?.(params);
    await Promise.resolve(this.agent.cancel(params)).catch(
      this.handleCatchRpcError("cancel", params),
    );
    this.callbacks.on_cancel_response?.(undefined, params);
  }
}
