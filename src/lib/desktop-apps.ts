// Download links for the BHSSS Exam desktop app (Electron, see electron/). Files live on Lovable CDN.
export const DESKTOP_APPS = [
  { os: "windows", label: "Windows", file: "BHSSS-Exam-Windows.zip", url: "/__l5e/assets-v1/b916fd43-b5f5-456a-9bc9-b9c1326b2c9f/win32-x64.zip" },
  { os: "mac", label: "Mac (Apple chip)", file: "BHSSS-Exam-Mac-Apple.zip", url: "/__l5e/assets-v1/bd7d3927-e7ca-48dd-908e-8b18ad7daaf4/darwin-arm64.zip" },
  { os: "mac", label: "Mac (Intel)", file: "BHSSS-Exam-Mac-Intel.zip", url: "/__l5e/assets-v1/42f60b7c-f6ca-43b0-be6e-d9919ba0eaae/darwin-x64.zip" },
  { os: "linux", label: "Linux", file: "BHSSS-Exam-Linux.zip", url: "/__l5e/assets-v1/30a88d7c-9ea2-4d7e-bcb7-692ab526346a/linux-x64.zip" },
] as const;
