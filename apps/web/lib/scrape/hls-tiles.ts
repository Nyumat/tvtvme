/** Sprite sheets advertised as a 1080p variant. The bytes are a low-res slide. */
export const isHlsTilesPlaylistUrl = (url: string): boolean => {
  const path = url.split(/[?#]/, 1)[0] ?? url;
  return /(?:^|\/)tiles(?:\.m3u8)?$/i.test(path);
};
