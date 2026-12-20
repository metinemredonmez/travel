// Paketin kendi tür denetimi için: Next uygulamalarında aynı türler `next/image-types/global` içinden gelir.
declare module '*.avif' {
  const image: { src: string; width: number; height: number };
  export default image;
}
declare module '*.webp' {
  const image: { src: string; width: number; height: number };
  export default image;
}
declare module '*.jpg' {
  const image: { src: string; width: number; height: number };
  export default image;
}
declare module '*.css';
