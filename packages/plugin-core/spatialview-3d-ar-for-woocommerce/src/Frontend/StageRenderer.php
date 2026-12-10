<?php
/**
 * Server-rendered Poster-First 3D & AR stage markup (CLS = 0.00).
 *
 * @package SpatialView\Frontend
 */

declare(strict_types=1);

namespace SpatialView\Frontend;

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

final class StageRenderer {

	/**
	 * Builds the server-rendered Poster-First stage HTML.
	 *
	 * @param array<string, mixed> $config Stage configuration.
	 * @return string Escaped HTML markup.
	 */
	public static function render( array $config ): string {
		$glb_url = isset( $config['glbUrl'] ) ? esc_url_raw( (string) $config['glbUrl'] ) : '';
		if ( '' === $glb_url ) {
			return '';
		}

		$id           = isset( $config['id'] ) ? sanitize_html_class( (string) $config['id'] ) : 'sv-stage-' . wp_rand( 1000, 9999 );
		$title        = isset( $config['title'] ) ? sanitize_text_field( (string) $config['title'] ) : __( '3D Product View', 'spatialview-3d-ar-for-woocommerce' );
		$poster_url   = isset( $config['posterUrl'] ) ? esc_url_raw( (string) $config['posterUrl'] ) : '';
		$usdz_url     = isset( $config['usdzUrl'] ) ? esc_url_raw( (string) $config['usdzUrl'] ) : '';
		$placement    = ( isset( $config['placement'] ) && 'wall' === $config['placement'] ) ? 'wall' : 'floor';
		$ar_scale     = ( isset( $config['arScale'] ) && 'auto' === $config['arScale'] ) ? 'auto' : 'fixed';
		$aspect_ratio = isset( $config['aspectRatio'] ) && preg_match( '/^\d+\s*\/\s*\d+$/', (string) $config['aspectRatio'] )
			? (string) $config['aspectRatio']
			: '1 / 1';

		$viewer_ver = file_exists( SPATIALVIEW_PLUGIN_DIR . 'assets/dist/spatialview-viewer.js' )
			? (string) filemtime( SPATIALVIEW_PLUGIN_DIR . 'assets/dist/spatialview-viewer.js' )
			: SPATIALVIEW_VERSION;

		$payload = array(
			'id'                  => $id,
			'productId'           => isset( $config['productId'] ) ? (int) $config['productId'] : 0,
			'title'               => $title,
			'glbUrl'              => $glb_url,
			'usdzUrl'             => $usdz_url,
			'posterUrl'           => $poster_url,
			'placement'           => $placement,
			'arScale'             => $ar_scale,
			'aspectRatio'         => $aspect_ratio,
			'autoHydrate'         => ! empty( $config['autoHydrate'] ),
			'productUrl'          => isset( $config['productUrl'] ) ? esc_url_raw( (string) $config['productUrl'] ) : '',
			'viewerModuleUrl'     => SPATIALVIEW_PLUGIN_URL . 'assets/dist/spatialview-viewer.js?ver=' . rawurlencode( $viewer_ver ),
			'environmentImageUrl' => SPATIALVIEW_PLUGIN_URL . 'assets/dist/assets/studio-softbox.hdr',
		);

		if ( ! empty( $config['dimensions'] ) && is_array( $config['dimensions'] ) ) {
			$payload['dimensions'] = array(
				'widthCm'  => isset( $config['dimensions']['widthCm'] ) ? (float) $config['dimensions']['widthCm'] : 0.0,
				'heightCm' => isset( $config['dimensions']['heightCm'] ) ? (float) $config['dimensions']['heightCm'] : 0.0,
				'depthCm'  => isset( $config['dimensions']['depthCm'] ) ? (float) $config['dimensions']['depthCm'] : 0.0,
			);
		}

		if ( ! empty( $config['swatches'] ) && is_array( $config['swatches'] ) ) {
			$payload['swatches'] = array_values( $config['swatches'] );
		}

		$json_attr = wp_json_encode( $payload, JSON_UNESCAPED_SLASHES );
		if ( ! is_string( $json_attr ) ) {
			return '';
		}

		$poster_html = '';
		if ( '' !== $poster_url ) {
			$poster_html = sprintf(
				'<img class="sv-poster-img" src="%1$s" alt="%2$s" width="800" height="800" decoding="async" fetchpriority="high" />',
				esc_url( $poster_url ),
				esc_attr( $title )
			);
		}

		$cube_svg = '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/><path d="m3.3 7 8.7 5 8.7-5"/><path d="M12 22V12"/></svg>';
		$ar_svg   = '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M3 7V5a2 2 0 0 1 2-2h2"/><path d="M17 3h2a2 2 0 0 1 2 2v2"/><path d="M21 17v2a2 2 0 0 1-2 2h-2"/><path d="M7 21H5a2 2 0 0 1-2-2v-2"/><path d="m12 7 4.5 2.6v5.2L12 17.4l-4.5-2.6V9.6Z"/><path d="M12 17.4v-5.2"/><path d="m16.5 9.6-4.5 2.6-4.5-2.6"/></svg>';

		return sprintf(
			'<div class="sv-root" id="%1$s" data-sv-config="%2$s">'
			. '<div class="sv-stage" style="--sv-aspect: %3$s;">'
			. '<div class="sv-viewer-slot"></div>'
			. '<div class="sv-poster-layer">'
			. '%4$s'
			. '<div class="sv-poster-actions">'
			. '<button type="button" class="sv-btn sv-btn-primary" data-sv-hydrate="3d">%7$s<span>%5$s</span></button>'
			. '<button type="button" class="sv-btn" data-sv-hydrate="ar">%8$s<span>%6$s</span></button>'
			. '</div>'
			. '</div>'
			. '</div>'
			. '</div>',
			esc_attr( $id ),
			esc_attr( $json_attr ),
			esc_attr( $aspect_ratio ),
			$poster_html,
			esc_html__( 'View in 3D', 'spatialview-3d-ar-for-woocommerce' ),
			esc_html__( 'View in Your Room', 'spatialview-3d-ar-for-woocommerce' ),
			$cube_svg,
			$ar_svg
		);
	}

	/**
	 * Returns the wp_kses allowlist for stage HTML markup.
	 *
	 * @return array<string, array<string, bool>>
	 */
	public static function allowed_html(): array {
		return array(
			'div'    => array(
				'class'            => true,
				'id'               => true,
				'style'            => true,
				'data-sv-config'   => true,
				'data-sv-enhanced' => true,
			),
			'img'    => array(
				'class'         => true,
				'src'           => true,
				'alt'           => true,
				'width'         => true,
				'height'        => true,
				'decoding'      => true,
				'fetchpriority' => true,
			),
			'button' => array(
				'type'            => true,
				'class'           => true,
				'data-sv-hydrate' => true,
			),
			'span'   => array(
				'class' => true,
			),
			'svg'    => array(
				'xmlns'           => true,
				'width'           => true,
				'height'          => true,
				'viewbox'         => true,
				'fill'            => true,
				'stroke'          => true,
				'stroke-width'    => true,
				'stroke-linecap'  => true,
				'stroke-linejoin' => true,
				'aria-hidden'     => true,
				'focusable'       => true,
			),
			'path'   => array(
				'd' => true,
			),
		);
	}
}
