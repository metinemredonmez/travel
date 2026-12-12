// catalog modülünün açık giriş noktası. Diğer modüller yalnız buradan içe aktarabilir (40 §4.2).
export { CatalogPublicModule } from './catalog.module.js';
export { PLACE_LINK_PROVIDER, type PlaceLinkProvider, type PlaceLinks } from './place-links.js';
