/**
 * yt-dlp-deno: High-level Deno module for managing yt-dlp download tasks, aria2-style.
 *
 * This module provides a DownloadManager that allows seamless management of multiple yt-dlp
 * download jobs, each tracked by a unique GID. It spawns yt-dlp as a subprocess per download,
 * parses structured progress information, and exposes a high-level Promise-based API.
 *
 * Example usage:
 *   const ytdlp = new YTDLp();
 *   const gid = await ytdlp.addUri('https://youtube.com/watch?v=xyz', { format: 'best' });
 *   const status = await ytdlp.getStatus(gid);
 *   const active = await ytdlp.getActive();
 */

export interface DownloadTaskOptions {
  /** yt-dlp options as key-value pairs (e.g. { format: "best" }) */
  [key: string]: string | boolean | number | undefined;
}

export interface DownloadStatus {
  gid: string;
  url: string;
  options: DownloadTaskOptions;
  status: "queued" | "active" | "error" | "finished" | "canceled";
  /** If active: progress fields, otherwise: final info or error */
  progress?: Record<string, unknown>;
  error?: string;
  outputFile?: string;
}

export class YTDLp {
  /** Internal task tracking map: gid -> internal state */
  private tasks: Map<string, any> = new Map();

  /** Generates a random, unique GID for each yt-dlp task */
  private generateGid(): string {
    // 16-char random hex string (collision risk minimized for in-memory use)
    let gid;
    do {
      gid = Array.from(crypto.getRandomValues(new Uint8Array(8)))
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("");
    } while (this.tasks.has(gid));
    return gid;
  }

  /** Build yt-dlp CLI args from options, injecting a parse able JSON progress template */
  private buildArgs(url: string, options: DownloadTaskOptions = {}): string[] {
    // Compose args from options
    const args: string[] = [];

    // default: quiet, progress via template, suppress unnecessary output
    args.push(
      "--no-colors",
      "--progress",
      "--no-warnings",
      "--newline",
      "--quiet",
    );

    // Set a JSON progress template for robust parsing
    // Output: download:{"downloaded":x,"total":x,"speed":x,"eta":x,"percent":x}
    const progressTemplate =
      'download:{"downloaded":%(progress.downloaded_bytes)s,"total":%(progress.total_bytes)s,"speed":%(progress.speed)s,"eta":%(progress.eta)s,"percent":%(progress.percent)s}';

    args.push("--progress-template", progressTemplate);

    // Map options to CLI args
    for (const [key, value] of Object.entries(options)) {
      if (typeof value === "boolean") {
        args.push(`--${key}`); // e.g. --extract-audio
      } else {
        args.push(`--${key}`, String(value));
      }
    }
    // Add the target url
    args.push(url);

    return args;
  }

  /**
   * Starts a new yt-dlp subprocess to download a URI (stub - just registers a new task for now)
   * @param uri The media/download URL.
   * @param options yt-dlp options (format, output, etc).
   * @returns A Promise resolving to the assigned gid for this download.
   */
  async addUri(
    uri: string,
    options: DownloadTaskOptions = {},
  ): Promise<string> {
    const gid = this.generateGid();
    this.tasks.set(gid, {
      gid,
      url: uri,
      options,
      status: "queued",
      progress: undefined,
      error: undefined,
      outputFile: undefined,
    });

    // Start yt-dlp download as a subprocess (fire & forget, update state as it runs)
    const args = this.buildArgs(uri, options);
    // Store promise for logic extensibility later if needed
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const _self = this;

    (async function () {
      let proc: Deno.ChildProcess | undefined;
      try {
        // Using Deno.Command for robust subprocess management
        const cmd = new Deno.Command("yt-dlp", {
          args,
          stdout: "piped",
          stderr: "piped",
        });
        proc = cmd.spawn();
        const decoder = new TextDecoder();
        const reader = proc.stdout.getReader();

        // Mark as active
        const task = _self.tasks.get(gid);
        if (task) {
          task.status = "active";
        }

        let buffered = "";
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          if (value) {
            buffered += decoder.decode(value, { stream: true });
            let nl;
            while ((nl = buffered.indexOf("\n")) !== -1) {
              const line = buffered.slice(0, nl).trim();
              buffered = buffered.slice(nl + 1);
              // Handle our progress output line
              if (line.startsWith("download:{")) {
                const idx = line.indexOf("{");
                try {
                  const jsonStr = line.slice(idx);
                  const progress = JSON.parse(jsonStr);
                  const task = _self.tasks.get(gid);
                  if (task) {
                    task.progress = progress;
                  }
                } catch (e) {
                  const task = _self.tasks.get(gid);
                  if (task) {
                    task.error = "[progress parse error] " + String(e);
                  }
                }
              }
              // Optionally parse and handle "error:" or "finished:" states here!
            }
          }
        }
        await reader.closed;
        // Read stderr for errors
        const errStr = decoder.decode(await proc.stderr.value);
        if (errStr) {
          const task = _self.tasks.get(gid);
          if (task) {
            task.error = errStr;
            task.status = "error";
          }
        } else {
          const task = _self.tasks.get(gid);
          if (task) {
            task.status = "finished";
          }
        }
      } catch (err) {
        const task = _self.tasks.get(gid);
        if (task) {
          task.error = "[process error] " + String(err);
          task.status = "error";
        }
      } finally {
        if (proc) {
          try {
            proc.kill();
          } catch (_) {
            // Ignore already closed
          }
        }
      }
    })();

    return gid;
  }

  /**
   * Get status/progress for a given task gid.
   * @param gid The GID of the download task.
   * @returns Promise resolving to DownloadStatus.
   */
  async getStatus(gid: string): Promise<DownloadStatus> {
    const task = this.tasks.get(gid);
    if (!task) {
      throw new Error(`No task found for gid: ${gid}`);
    }
    return { ...task };
  }

  /**
   * List all currently active (non-finished/canceled) download tasks.
   * @returns Promise resolving to a list of DownloadStatus objects for active downloads.
   */
  async getActive(): Promise<DownloadStatus[]> {
    return Array.from(this.tasks.values()).filter(
      (t) => t.status === "active" || t.status === "queued",
    );
  }
}
