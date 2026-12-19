// Миниатюры обложек: Google отдаёт картинку нужного размера по суффиксу =wNNN-hNNN
export const thumb = (url: string | null | undefined, px = 400) =>
  url ? url.replace(/=w\d+-h\d+/, `=w${px}-h${px}`) : url
