const PLAYLIST_PATTERNS = [
  /open\.spotify\.com\/playlist\/([A-Za-z0-9]+)/i,
  /spotify\.link\/([A-Za-z0-9]+)/i,
  /spotify:playlist:([A-Za-z0-9]+)/i,
];

export function extractSpotifyPlaylistId(input: string): string | null {
  const trimmed = input.trim();
  for (const pattern of PLAYLIST_PATTERNS) {
    const match = trimmed.match(pattern);
    if (match?.[1] && !trimmed.includes("spotify.link")) {
      return match[1];
    }
    if (match?.[1] && pattern.source.includes("spotify:playlist")) {
      return match[1];
    }
  }

  // Bare playlist id
  if (/^[A-Za-z0-9]{22}$/.test(trimmed)) {
    return trimmed;
  }

  const openMatch = trimmed.match(
    /open\.spotify\.com\/playlist\/([A-Za-z0-9]+)/i,
  );
  return openMatch?.[1] ?? null;
}

export function isSpotifyPlaylistUrl(input: string): boolean {
  return extractSpotifyPlaylistId(input) !== null;
}
