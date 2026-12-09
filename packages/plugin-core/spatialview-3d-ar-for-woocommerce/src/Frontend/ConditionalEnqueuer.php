<?php
/**
 * Conditional zero-overhead frontend asset loader.
 * Enqueues 0 bytes of CSS/JS on pages and WooCommerce products without 3D models.
 *
 * @package SpatialView\Frontend
 */

declare(strict_types=1);

namespace SpatialView\Frontend;

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

final class ConditionalEnqueuer {

	public const STYLE_HANDLE  = 'spatialview-stage';
	public const MODULE_HANDLE = 'spatialview-bootstrap';

	private static bool $enqueued = false;

	public function register(): void {
		add_action( 'wp_enqueue_scripts', array( $this, 'maybe_enqueue_for_request' ), 20 );
	}

	public function maybe_enqueue_for_request(): void {
		if ( ! self::current_page_needs_3d() ) {
			return;
		}
		self::enqueue_assets();
	}

	public static function current_page_needs_3d(): bool {
		if ( is_admin() ) {
			return false;
		}

		// 1. WooCommerce single product fast meta check (_sv_has_3d).
		if ( function_exists( 'is_product' ) && is_product() && function_exists( 'wc_get_product' ) ) {
			$post_id = get_queried_object_id();
			if ( $post_id > 0 ) {
				$product = wc_get_product( $post_id );
				if ( $product && 'yes' === $product->get_meta( '_sv_has_3d', true ) ) {
					return true;
				}
			}
		}

		// 2. Standalone Gutenberg block or shortcode on any post/page.
		$post = get_post();
		if ( $post instanceof \WP_Post ) {
			if ( function_exists( 'has_block' ) && has_block( 'spatialview/model-viewer', $post ) ) {
				return true;
			}
			if ( function_exists( 'has_shortcode' ) && has_shortcode( $post->post_content, 'spatialview_viewer' ) ) {
				return true;
			}
		}

		return false;
	}

	public static function enqueue_assets(): void {
		if ( self::$enqueued ) {
			return;
		}
		self::$enqueued = true;

		$dist_url  = SPATIALVIEW_PLUGIN_URL . 'assets/dist/';
		$dist_path = SPATIALVIEW_PLUGIN_DIR . 'assets/dist/';
		$version   = file_exists( $dist_path . 'spatialview-bootstrap.js' )
			? SPATIALVIEW_VERSION . '.' . (string) filemtime( $dist_path . 'spatialview-bootstrap.js' )
			: SPATIALVIEW_VERSION;

		if ( file_exists( $dist_path . 'spatialview.css' ) ) {
			wp_enqueue_style(
				self::STYLE_HANDLE,
				$dist_url . 'spatialview.css',
				array(),
				$version
			);
		}

		$bootstrap_url = $dist_url . 'spatialview-bootstrap.js';
		if ( function_exists( 'wp_enqueue_script_module' ) ) {
			wp_enqueue_script_module(
				self::MODULE_HANDLE,
				$bootstrap_url,
				array(),
				$version
			);
		} else {
			wp_enqueue_script(
				self::MODULE_HANDLE,
				$bootstrap_url,
				array(),
				$version,
				true
			);
			add_filter(
				'script_loader_tag',
				static function ( string $tag, string $handle ): string {
					if ( self::MODULE_HANDLE !== $handle ) {
						return $tag;
					}
					return str_replace( ' src=', ' type="module" src=', $tag );
				},
				10,
				2
			);
		}
	}
}
