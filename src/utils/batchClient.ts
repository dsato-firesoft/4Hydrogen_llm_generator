export interface BatchSentenceEvent {
  index: number;
  total: number;
  chapterId: string;
  paragraphId: string;
  paragraphLabel: string;
  sentenceId: string;
  originalLineNumber: number;
  originalText: string;
  reading: string;
  note?: string;
  savedFilePath: string;
  unifiedProgress: string;
}

export interface BatchStartEvent {
  total: number;
  scope: "interval" | "chapter" | "corpus";
  mode: "generate" | "verify";
  model: string;
}

export interface BatchDoneEvent {
  processed: number;
  total: number;
  aborted: boolean;
}

export interface RunBatchParams {
  scope: "interval" | "chapter" | "corpus";
  chapterId?: string;
  intervalIndex?: 1 | 2 | 3;
  mode: "generate" | "verify";
  signal: AbortSignal;
  onStart?: (data: BatchStartEvent) => void;
  onStatus?: (message: string) => void;
  onSentence?: (data: BatchSentenceEvent) => void;
  onDone?: (data: BatchDoneEvent) => void;
  onError?: (message: string) => void;
}

export async function runGeminiBatchStream(params: RunBatchParams): Promise<void> {
  const response = await fetch("/api/batch/run", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      scope: params.scope,
      chapterId: params.chapterId,
      intervalIndex: params.intervalIndex,
      mode: params.mode,
    }),
    signal: params.signal,
  });

  if (!response.ok || !response.body) {
    const errText = await response.text().catch(() => "");
    throw new Error(errText || `HTTP ${response.status}`);
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8");
  let buffer = "";

  const processBlock = (block: string) => {
    const lines = block.split("\n");
    let eventName = "message";
    let dataLine = "";

    for (const line of lines) {
      if (line.startsWith(":")) continue;
      if (line.startsWith("event:")) {
        eventName = line.slice(6).trim();
      } else if (line.startsWith("data:")) {
        dataLine += line.slice(5).trim();
      }
    }

    if (!dataLine) return;
    try {
      const parsed = JSON.parse(dataLine);
      if (eventName === "start") {
        params.onStart?.(parsed as BatchStartEvent);
      } else if (eventName === "status") {
        params.onStatus?.((parsed as { message: string }).message);
      } else if (eventName === "sentence") {
        params.onSentence?.(parsed as BatchSentenceEvent);
      } else if (eventName === "done") {
        params.onDone?.(parsed as BatchDoneEvent);
      } else if (eventName === "error") {
        params.onError?.((parsed as { error: string }).error);
      }
    } catch {
      // ignore malformed chunk
    }
  };

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    let sepIdx = buffer.indexOf("\n\n");
    while (sepIdx !== -1) {
      const block = buffer.slice(0, sepIdx).trim();
      buffer = buffer.slice(sepIdx + 2);
      if (block) processBlock(block);
      sepIdx = buffer.indexOf("\n\n");
    }
  }

  if (buffer.trim()) {
    processBlock(buffer.trim());
  }
}
