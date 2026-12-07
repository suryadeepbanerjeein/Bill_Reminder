const GITHUB_PROJECT = "suryadeepbanerjeein/Bill_Reminder";

export const GITHUB_REPOSITORY = `https://github.com/${GITHUB_PROJECT}`;
export const GITHUB_RELEASES = `${GITHUB_REPOSITORY}/releases`;
export const GITHUB_LATEST_RELEASE_API = `https://api.github.com/repos/${GITHUB_PROJECT}/releases/latest`;

export function androidDownloadUrl(filename: string) {
  return `${GITHUB_RELEASES}/latest/download/${encodeURIComponent(filename)}`;
}
