<?php
/**
 * Server-side render template for the spatialview/model-viewer Gutenberg block.
 *
 * @var array<string, mixed> $attributes Block attributes.
 * @var string               $content    Block content.
 * @var \WP_Block            $block      Block instance.
 *
 * @package SpatialView
 */

declare(strict_types=1);

use SpatialView\Frontend\ConditionalEnqueuer;
use SpatialView\Frontend\StageRenderer;

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

$glb_url = isset( $attributes['glbUrl'] ) ? esc_url_raw( (string) $attributes['glbUrl'] ) : '';
if ( '' === $glb_url ) {
	return;
}

ConditionalEnqueuer::enqueue_assets();

$swatches = array();
if ( ! empty( $attributes['swatchesJson'] ) ) {
	$decoded = json_decode( (string) $attributes['swatchesJson'], true );
	if ( is_array( $decoded ) ) {
		$swatches = $decoded;
	}
}

$stage_html = StageRenderer::render(
	array(
		'id'          => 'sv-block-' . substr( md5( $glb_url . wp_json_encode( $attributes ) ), 0, 8 ),
		'title'       => isset( $attributes['title'] ) ? (string) $attributes['title'] : __( '3D Product View', 'spatialview-3d-ar-for-woocommerce' ),
		'glbUrl'      => $glb_url,
		'usdzUrl'     => isset( $attributes['usdzUrl'] ) ? (string) $attributes['usdzUrl'] : '',
		'posterUrl'   => isset( $attributes['posterUrl'] ) ? (string) $attributes['posterUrl'] : '',
		'placement'   => isset( $attributes['placement'] ) ? (string) $attributes['placement'] : 'floor',
		'arScale'     => isset( $attributes['arScale'] ) ? (string) $attributes['arScale'] : 'fixed',
		'aspectRatio' => isset( $attributes['aspectRatio'] ) ? (string) $attributes['aspectRatio'] : '1 / 1',
		'productUrl'  => (string) get_permalink(),
		'dimensions'  => array(
			'widthCm'  => isset( $attributes['widthCm'] ) ? (float) $attributes['widthCm'] : 0.0,
			'heightCm' => isset( $attributes['heightCm'] ) ? (float) $attributes['heightCm'] : 0.0,
			'depthCm'  => isset( $attributes['depthCm'] ) ? (float) $attributes['depthCm'] : 0.0,
		),
		'swatches'    => $swatches,
	)
);

if ( '' === $stage_html ) {
	return;
}

printf(
	'<div %1$s>%2$s</div>',
	get_block_wrapper_attributes(), // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped
	$stage_html // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped
);
