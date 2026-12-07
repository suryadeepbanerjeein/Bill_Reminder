import { useEffect, useState } from "react";
import Navbar from "../components/layout/Navbar";
import Footer from "../components/layout/Footer";
import {
  androidDownloadUrl,
  GITHUB_LATEST_RELEASE_API,
  GITHUB_RELEASES,
} from "../lib/github";

const APK_BUILDS = [
  { name: "Universal APK", file: "Bill-Reminder-Universal.apk", description: "For most Android phones and tablets." },
  { name: "ARM64 APK", file: "Bill-Reminder-arm64-v8a.apk", description: "For modern 64-bit ARM phones and tablets." },
  { name: "ARMv7 APK", file: "Bill-Reminder-armeabi-v7a.apk", description: "For older 32-bit ARM phones and tablets." },
  { name: "x86_64 APK", file: "Bill-Reminder-x86_64.apk", description: "For 64-bit Intel devices and emulators." },
  { name: "x86 APK", file: "Bill-Reminder-x86.apk", description: "For older Intel devices and emulators." },
];

type AndroidBuild = (typeof APK_BUILDS)[number];
type Release = {
  tag_name: string;
  assets: { name: string; state: string }[];
};

type ReleaseState =
  | { status: "checking" | "unpublished" | "unavailable" }
  | { status: "published"; version: string; builds: AndroidBuild[] };

const focusRing = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-surface";

const downloadIcon = (
  <svg aria-hidden="true" width="18" height="18" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
    <path strokeLinecap="round" strokeLinejoin="round" d="M12 3v12m-4-4 4 4 4-4M5 16v3a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-3" />
  </svg>
);

const arrowIcon = (
  <svg aria-hidden="true" width="16" height="16" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
    <path strokeLinecap="round" strokeLinejoin="round" d="M7 17 17 7M7 7h10v10" />
  </svg>
);

export default function Download() {
  const [release, setRelease] = useState<ReleaseState>({ status: "checking" });

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    const timeout = window.setTimeout(() => controller.abort(), 5_000);

    async function loadRelease() {
      try {
        const response = await fetch(GITHUB_LATEST_RELEASE_API, { signal: controller.signal });
        if (!active) return;
        if (response.status === 404) {
          setRelease({ status: "unpublished" });
          return;
        }
        if (!response.ok) throw new Error("GitHub releases request failed");

        const latest: Release = await response.json();
        const publishedFiles = new Set(
          latest.assets.filter((asset) => asset.state === "uploaded").map((asset) => asset.name),
        );
        const builds = APK_BUILDS.filter((build) => publishedFiles.has(build.file));
        if (active) setRelease({ status: "published", version: latest.tag_name, builds });
      } catch {
        if (active) setRelease({ status: "unavailable" });
      } finally {
        window.clearTimeout(timeout);
      }
    }

    void loadRelease();
    return () => {
      active = false;
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, []);

  const version = release.status === "published" ? release.version : "";
  const [primaryBuild, ...otherBuilds] = release.status === "published" ? release.builds : [];
  const releaseMessage = {
    checking: "Checking GitHub for the Android release.",
    unpublished: "The APK will be available here when the first release is published on GitHub.",
    unavailable: "GitHub’s release status is temporarily unavailable. Check the release page for the APK.",
    published: "The latest GitHub release does not include an Android APK yet.",
  }[release.status];

  return (
    <div className="min-h-screen bg-canvas">
      <Navbar />
      <main className="mx-auto max-w-5xl px-6 pb-16 pt-14 sm:pb-24 sm:pt-20">
        <div className="grid items-start gap-8 md:grid-cols-[1fr_0.85fr] md:gap-14 lg:gap-20">
          <div>
            <img
              src="/logo-mark.png"
              alt=""
              className="mb-6 h-16 w-16 object-contain"
              width="64"
              height="64"
            />
            <h1 className="text-balance text-[clamp(2.25rem,5.5vw,3.5rem)] font-extrabold leading-[1.05] tracking-[-0.035em] text-primary">
              Download Bill Reminder
            </h1>
            <p className="mt-4 max-w-[42ch] text-base leading-relaxed text-secondary">
              Install the Android app directly from GitHub Releases.
            </p>
          </div>

          <section aria-labelledby="android-release" className="rounded-2xl border border-border bg-surface p-6 sm:p-8">
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
              <h2 id="android-release" className="text-xl font-bold tracking-[-0.02em] text-primary">
                {release.status === "unpublished" ? "First Android release" : "Android release"}
              </h2>
              {release.status === "published" && (
                <span className="max-w-full break-all text-sm font-semibold text-secondary">{release.version}</span>
              )}
            </div>
            <p role="status" className="mt-2 min-h-[3em] text-sm leading-relaxed text-secondary">
              {primaryBuild ? primaryBuild.description : releaseMessage}
            </p>

            <a
              href={primaryBuild ? androidDownloadUrl(version, primaryBuild.file) : GITHUB_RELEASES}
              className={`mt-5 inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-input bg-accent px-4 py-3 text-center text-sm font-bold text-accent-text transition-colors hover:bg-accent-hover ${focusRing}`}
            >
              {primaryBuild ? downloadIcon : arrowIcon}
              {primaryBuild ? `Download ${primaryBuild.name}` : "View GitHub releases"}
            </a>

            {primaryBuild && (
              <a
                href={`${GITHUB_RELEASES}/tag/${encodeURIComponent(version)}`}
                className={`mt-4 inline-flex min-h-10 items-center gap-2 rounded-input text-sm font-semibold text-secondary underline underline-offset-4 hover:text-primary ${focusRing}`}
              >
                Release notes on GitHub {arrowIcon}
              </a>
            )}

            {otherBuilds.length > 0 && (
              <details className="mt-4 border-t border-border pt-3">
                <summary className={`cursor-pointer rounded-input py-2 text-sm font-semibold text-primary ${focusRing}`}>
                  Other Android builds
                </summary>
                <ul className="mt-1 divide-y divide-border">
                  {otherBuilds.map((build) => (
                    <li key={build.file}>
                      <a
                        href={androidDownloadUrl(version, build.file)}
                        className={`flex min-h-12 items-center justify-between gap-3 rounded-input py-3 text-primary hover:text-accent ${focusRing}`}
                      >
                        <span>
                          <span className="block text-sm font-semibold">{build.name}</span>
                          <span className="block text-sm leading-relaxed text-secondary">{build.description}</span>
                        </span>
                        <span className="shrink-0">{downloadIcon}</span>
                      </a>
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </section>
        </div>
      </main>
      <Footer />
    </div>
  );
}
