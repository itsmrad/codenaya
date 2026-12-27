/**
 * Turns a Chat Completions request, which AgentKit and the AI SDK make, into the Responses
 * request OpenAI takes on a ChatGPT plan. Only the fields named here are sent: it refuses many
 * others, `temperature` and every output limit among them. Loaded by the relay too: Web APIs only.
 */

type Fields = Record<string, unknown>;

interface ChatMessage {
  role: string;
  content?: string | ChatPart[] | null;
  tool_calls?: { id: string; function: { name: string; arguments: string } }[] | null;
  tool_call_id?: string;
}

interface ChatPart {
  type: string;
  text?: string;
  image_url?: string | { url: string; detail?: string };
}

interface ChatRequest {
  model?: unknown;
  messages?: ChatMessage[];
  tools?: { function: Fields & { name: string } }[];
  tool_choice?: unknown;
  parallel_tool_calls?: unknown;
  response_format?: { type?: string; json_schema?: Fields };
}

/** A plan takes function tools only inside a namespace. */
const NAMESPACE = "codenaya";

const textOf = (content: ChatMessage["content"]) =>
  typeof content === "string" ? content : (content ?? []).map((part) => part.text ?? "").join("");

const inputParts = (content: ChatMessage["content"]) =>
  typeof content === "string" || !content
    ? content ?? ""
    : content.map((part) => {
        if (part.type !== "image_url") return { type: "input_text", text: part.text ?? "" };
        const image = typeof part.image_url === "string" ? { url: part.image_url } : part.image_url;
        return { type: "input_image", image_url: image?.url, ...(image?.detail && { detail: image.detail }) };
      });

function inputItems(message: ChatMessage): Fields[] {
  switch (message.role) {
    case "assistant": {
      const text = textOf(message.content);
      return [
        ...(text ? [{ role: "assistant", content: text }] : []),
        ...(message.tool_calls ?? []).map((call) => ({
          type: "function_call", namespace: NAMESPACE, call_id: call.id,
          name: call.function.name, arguments: call.function.arguments,
        })),
      ];
    }
    case "tool":
      return [{ type: "function_call_output", call_id: message.tool_call_id, output: inputParts(message.content) }];
    case "user":
      return [{ role: "user", content: inputParts(message.content) }];
    default:
      // "system" is refused as an input item.
      return [{ role: "developer", content: textOf(message.content) }];
  }
}

export function toResponsesRequest(request: ChatRequest): Fields {
  const messages = request.messages ?? [];
  const first = messages.findIndex(({ role }) => role !== "system" && role !== "developer");
  const intro = first === -1 ? messages.length : first;
  const { tools, tool_choice: choice, response_format: format } = request;
  return {
    model: request.model,
    ...(intro > 0 && { instructions: messages.slice(0, intro).map(({ content }) => textOf(content)).join("\n\n") }),
    input: messages.slice(intro).flatMap(inputItems),
    ...(tools?.length && {
      tools: [{
        type: "namespace", name: NAMESPACE, description: "Tools for working on the user's app.",
        tools: tools.map(({ function: { name, description, parameters } }) => ({ type: "function", name, description, parameters, strict: false })),
      }],
      // How a named tool inside a namespace is asked for isn't documented: the model chooses.
      tool_choice: typeof choice === "string" ? choice : "auto",
      parallel_tool_calls: request.parallel_tool_calls !== false,
    }),
    ...(format?.type === "json_schema" && { text: { format: { type: "json_schema", ...format.json_schema } } }),
    ...(format?.type === "json_object" && { text: { format: { type: "json_object" } } }),
    store: false,
    stream: true,
  };
}
