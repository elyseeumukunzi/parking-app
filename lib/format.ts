export const formatRwf = (n: number): string =>
  `${Math.round(Number(n) || 0).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',')} RWF`;

export const formatDate = (d: string): string => {
  const [y, m, day] = d.split('-');
  return y && m && day ? `${day}/${m}/${y}` : d;
};

export const formatTime = (t: string): string => t.slice(0, 5);

export const normalizePlate = (s: string): string => s.toUpperCase().replace(/[\s-]+/g, '');

export const MIN_PLATE_LEN = 3;
