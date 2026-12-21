export type HomebrewFormulaInput = {
  repoSlug: string;
  version: string;
  sha256: string;
  description: string;
  license: string;
};

export function renderHomebrewFormula({
  repoSlug,
  version,
  sha256,
  description,
  license,
}: HomebrewFormulaInput): string {
  const cleanDescription = description.replace(/\.$/, "").replace(/"/g, '\\"');
  const homepage = `https://github.com/${repoSlug}`;
  const tarballUrl = `${homepage}/releases/download/v${version}/urakle-${version}.tgz`;
  return [
    "class Urakle < Formula",
    `  desc "${cleanDescription}"`,
    `  homepage "${homepage}"`,
    `  url "${tarballUrl}"`,
    `  sha256 "${sha256}"`,
    `  license "${license}"`,
    "",
    '  depends_on "node"',
    "",
    "  def install",
    '    libexec.install Dir["*"]',
    '    (bin/"urakle").write <<~EOS',
    "      #!/bin/sh",
    '      exec "#{Formula["node"].opt_bin}/node" --disable-warning=ExperimentalWarning "#{libexec}/apps/server/bin/urakle.js" "$@"',
    "    EOS",
    "  end",
    "",
    "  test do",
    '    assert_equal version.to_s, shell_output("#{bin}/urakle --version").strip',
    "  end",
    "end",
    "",
  ].join("\n");
}
