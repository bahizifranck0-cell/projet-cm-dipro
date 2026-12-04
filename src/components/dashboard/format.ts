// Format des montants du tableau de bord (équivalent USD, comme sur la maquette : « $4,850 »).
export const nf = (v: number, d = 0) => v.toLocaleString("en-US", { maximumFractionDigits: d });
export const usd = (v: number) => {
  const a = Math.abs(v), cents = a < 1000 && a % 1 !== 0;
  return `${v < 0 ? "-" : ""}$${a.toLocaleString("en-US", { minimumFractionDigits: cents ? 2 : 0, maximumFractionDigits: cents ? 2 : 0 })}`;
};
