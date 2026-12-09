export interface SwatchOption {
  id: string;
  label: string;
  variantName: string;
  color: string;
  roughness?: number;
}

export interface SpatialViewDimensions {
  widthCm?: number;
  heightCm?: number;
  depthCm?: number;
}

export interface SpatialViewConfig {
  id: string;
  productId?: number;
  variationId?: string;
  title: string;
  glbUrl: string;
  usdzUrl?: string;
  posterUrl?: string;
  environmentImageUrl?: string;
  placement?: 'floor' | 'wall';
  arScale?: 'fixed' | 'auto';
  aspectRatio?: string;
  autoHydrate?: boolean;
  cameraOrbit?: string;
  dimensions?: SpatialViewDimensions;
  swatches?: SwatchOption[];
  viewerModuleUrl?: string;
  productUrl?: string;
}

export type DimensionUnit = 'cm' | 'in';

export interface HydrateOptions {
  openAr?: boolean;
  initialMaterial?: string;
}
