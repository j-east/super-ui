cask "super-ui" do
  version "0.6.1"
  sha256 "a6ee7fd1e3d40037de175033ea48ceeb9cba46ded37e381d0457e3eaf0fc9f32"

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
