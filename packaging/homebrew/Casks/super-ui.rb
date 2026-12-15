cask "super-ui" do
  version "0.8.0"
  sha256 "47549808a041efa676bc86c76c7d66bb9c4e40a483a699731119b8ea5860035b"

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
