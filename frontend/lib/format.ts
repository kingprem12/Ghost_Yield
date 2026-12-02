export function shortHex(value: string, head = 6, tail = 4): string {
  if (value.length <= head + tail + 1) return value;
  return `${value.slice(0, head)}…${value.slice(-tail)}`;
}

const timeFormat = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", second: "2-digit" });
const dateTimeFormat = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
});
const fullFormat = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "medium" });

/** "10:42:07" for today, "Dec 1, 10:42" otherwise. */
export function formatTimestamp(ms: number, now = Date.now()): string {
  const date = new Date(ms);
  const today = new Date(now);
  return date.toDateString() === today.toDateString() ? timeFormat.format(date) : dateTimeFormat.format(date);
}

export function formatFullTimestamp(ms: number): string {
  return fullFormat.format(new Date(ms));
}

/** "4 min ago", "2 h ago", "just now". */
export function formatRelative(ms: number, now = Date.now()): string {
  const seconds = Math.round((now - ms) / 1000);
  if (seconds < 10) return "just now";
  if (seconds < 60) return `${seconds} s ago`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours} h ago`;
  return `${Math.round(hours / 24)} days ago`;
}

/** Countdown text: "9:41", "1:02:05", "3 days 4 h". */
export function formatCountdown(ms: number): string {
  if (ms <= 0) return "0:00";
  const total = Math.floor(ms / 1000);
  const days = Math.floor(total / 86_400);
  const hours = Math.floor((total % 86_400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  if (days > 0) return `${days} day${days === 1 ? "" : "s"} ${hours} h`;
  const mm = hours > 0 ? String(minutes).padStart(2, "0") : String(minutes);
  const ss = String(seconds).padStart(2, "0");
  return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`;
}

/** Human duration for long spans such as the reward runway: "41 years", "12 days", "5 h". */
export function formatDuration(seconds: bigint): string {
  const s = Number(seconds);
  if (s >= 365 * 86_400 * 2) return `${Math.floor(s / (365 * 86_400)).toLocaleString("en-US")} years`;
  if (s >= 86_400 * 2) return `${Math.floor(s / 86_400)} days`;
  if (s >= 3600 * 2) return `${Math.floor(s / 3600)} h`;
  if (s >= 120) return `${Math.floor(s / 60)} min`;
  return `${s} s`;
}
