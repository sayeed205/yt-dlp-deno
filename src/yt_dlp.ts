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
