<?php
/**
 * Main plugin bootstrapper.
 *
 * @package SpatialView
 */

declare(strict_types=1);

namespace SpatialView;

use SpatialView\Frontend\ConditionalEnqueuer;
use SpatialView\Frontend\StageRenderer;
use SpatialView\Security\ModelUploadValidator;
use SpatialView\WooCommerce\GalleryBridge;
use SpatialView\WooCommerce\ProductMetabox;

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

final class Plugin {

	private static ?self $instance = null;

	public static function instance(): self {
		if ( null === self::$instance ) {
			self::$instance = new self();
		}
		return self::$instance;
	}

	public function init(): void {
		( new ModelUploadValidator() )->register();
		( new ConditionalEnqueuer() )->register();

		add_action( 'init', array( $this, 'register_block_and_shortcode' ) );

		if ( class_exists( 'WooCommerce' ) ) {
			( new GalleryBridge() )->register();
			if ( is_admin() ) {
				( new ProductMetabox() )->register();
			}
		}
	}

	public function register_block_and_shortcode(): void {
		$block_dir = SPATIALVIEW_PLUGIN_DIR . 'blocks/model-viewer';
		if ( file_exists( $block_dir . '/block.json' ) ) {
			register_block_type( $block_dir );
		}

		add_shortcode(
			'spatialview_viewer',
			static function ( $atts ): string {
				$atts = shortcode_atts(
					array(
						'glb'       => '',
						'usdz'      => '',
						'poster'    => '',
						'title'     => __( '3D Product View', 'spatialview-3d-ar-for-woocommerce' ),
						'placement' => 'floor',
						'ar_scale'  => 'fixed',
						'aspect'    => '1 / 1',
					),
					(array) $atts,
					'spatialview_viewer'
				);

				if ( empty( $atts['glb'] ) ) {
					return '';
				}

				ConditionalEnqueuer::enqueue_assets();

				return StageRenderer::render(
					array(
						'id'          => 'sv-sc-' . substr( md5( $atts['glb'] ), 0, 8 ),
						'title'       => (string) $atts['title'],
						'glbUrl'      => esc_url_raw( (string) $atts['glb'] ),
						'usdzUrl'     => esc_url_raw( (string) $atts['usdz'] ),
						'posterUrl'   => esc_url_raw( (string) $atts['poster'] ),
						'placement'   => 'wall' === $atts['placement'] ? 'wall' : 'floor',
						'arScale'     => 'auto' === $atts['ar_scale'] ? 'auto' : 'fixed',
						'aspectRatio' => sanitize_text_field( (string) $atts['aspect'] ),
					)
				);
			}
		);
	}
}
