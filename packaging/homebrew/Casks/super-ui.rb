cask "super-ui" do
  version "0.7.0"
  sha256 "14c63d868e0c22d19a850eb3b8937cbb9de3fbdeb53aada0e37bc12e6c6e3e31"

  url "https://github.com/j-east/super-ui/releases/download/v#{version}/Super-UI-#{version}-arm64.zip"
  name "Super UI"
  desc "Run Claude Code, Antigravity and Codex sessions side by side in one window"
  homepage "https://github.com/j-east/super-ui"

  livecheck do
    url :url
    strategy :github_latest
  end

  depends_on arch: :arm64
  depends_on macos: :ventura

  app "Super UI.app"

  zap trash: "~/Library/Application Support/claude-pane"
end
