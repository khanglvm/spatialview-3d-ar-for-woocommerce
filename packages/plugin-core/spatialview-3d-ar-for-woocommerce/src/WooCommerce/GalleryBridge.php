<?php
/**
 * Dual WooCommerce Gallery Bridge (Block Themes + Classic Themes).
 * Renders the Poster-First 3D & AR stage on 3D-enabled products while leaving
 * non-3D products completely untouched with zero enqueued assets.
 *
 * @package SpatialView\WooCommerce
 */

declare(strict_types=1);

namespace SpatialView\WooCommerce;

use SpatialView\Frontend\ConditionalEnqueuer;
use SpatialView\Frontend\StageRenderer;

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

final class GalleryBridge {

	/** @var array<int, bool> */
	private array $rendered_products = array();

	public function register(): void {
		// WooCommerce Block Themes (Twenty Twenty-Five, WooCommerce Product Gallery blocks).
		add_filter( 'render_block_woocommerce/product-image-gallery', array( $this, 'filter_block_gallery' ), 10, 2 );
		add_filter( 'render_block_woocommerce/product-gallery', array( $this, 'filter_block_gallery' ), 10, 2 );

		// Classic WooCommerce Themes (Storefront, etc.) fallback if block gallery did not run.
		add_action( 'woocommerce_before_single_product_summary', array( $this, 'render_classic_stage' ), 15 );
	}

	/**
	 * @param string               $block_content Rendered block HTML.
	 * @param array<string, mixed> $block         Parsed block array.
	 * @return string
	 */
	public function filter_block_gallery( string $block_content, array $block ): string {
		if ( ! function_exists( 'is_product' ) || ! is_product() || ! function_exists( 'wc_get_product' ) ) {
			return $block_content;
		}
		$product = wc_get_product( get_queried_object_id() );
		if ( ! $product || 'yes' !== $product->get_meta( '_sv_has_3d', true ) ) {
			return $block_content;
		}

		$stage_html = $this->render_for_product( $product );
		if ( '' === $stage_html ) {
			return $block_content;
		}

		// Mark gallery container cleanly using WordPress core WP_HTML_Tag_Processor.
		if ( class_exists( \WP_HTML_Tag_Processor::class ) ) {
			$processor = new \WP_HTML_Tag_Processor( $block_content );
			if ( $processor->next_tag() ) {
				$processor->set_attribute( 'data-sv-enhanced', 'true' );
				$block_content = $processor->get_updated_html();
			}
		}

		return '<div class="sv-woo-gallery-stage">' . $stage_html . '</div>';
	}

	public function render_classic_stage(): void {
		if ( ! function_exists( 'is_product' ) || ! is_product() || ! function_exists( 'wc_get_product' ) ) {
			return;
		}
		$product = wc_get_product( get_queried_object_id() );
		if ( ! $product || 'yes' !== $product->get_meta( '_sv_has_3d', true ) ) {
			return;
		}
		$product_id = $product->get_id();
		if ( ! empty( $this->rendered_products[ $product_id ] ) ) {
			return;
		}

		$stage_html = $this->render_for_product( $product );
		if ( '' !== $stage_html ) {
			// StageRenderer::render returns strictly escaped HTML.
			echo '<div class="sv-woo-classic-stage">' . $stage_html . '</div>'; // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped
		}
	}

	private function render_for_product( \WC_Product $product ): string {
		$product_id = $product->get_id();
		if ( ! empty( $this->rendered_products[ $product_id ] ) ) {
			return '';
		}

		$glb_url = (string) $product->get_meta( '_sv_glb_url', true );
		if ( '' === $glb_url ) {
			return '';
		}

		$this->rendered_products[ $product_id ] = true;
		ConditionalEnqueuer::enqueue_assets();

		$poster_url = (string) $product->get_meta( '_sv_poster_url', true );
		if ( '' === $poster_url ) {
			$image_id = $product->get_image_id();
			if ( $image_id ) {
				$poster_url = (string) wp_get_attachment_image_url( (int) $image_id, 'large' );
			}
		}

		$dims_raw     = (string) $product->get_meta( '_sv_dimensions_json', true );
		$swatches_raw = (string) $product->get_meta( '_sv_swatches_json', true );
		$dims         = json_decode( $dims_raw, true );
		$swatches     = json_decode( $swatches_raw, true );

		return StageRenderer::render(
			array(
				'id'          => 'sv-product-' . $product_id,
				'productId'   => $product_id,
				'title'       => $product->get_name(),
				'glbUrl'      => $glb_url,
				'usdzUrl'     => (string) $product->get_meta( '_sv_usdz_url', true ),
				'posterUrl'   => $poster_url,
				'placement'   => (string) $product->get_meta( '_sv_placement', true ) ?: 'floor',
				'arScale'     => (string) $product->get_meta( '_sv_ar_scale', true ) ?: 'fixed',
				'aspectRatio' => '1 / 1',
				'productUrl'  => (string) get_permalink( $product_id ),
				'dimensions'  => is_array( $dims ) ? $dims : array(),
				'swatches'    => is_array( $swatches ) ? $swatches : array(),
			)
		);
	}
}
