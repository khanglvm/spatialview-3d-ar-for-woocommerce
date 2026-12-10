<?php
/**
 * Plugin Name:       SpatialView 3D & AR for WooCommerce
 * Plugin URI:        https://github.com/khanglvm/spatialview-3d-ar-for-woocommerce
 * Description:       Poster-first 3D model viewer and mobile AR for WooCommerce products and WordPress blocks with zero bytes loaded on non-3D pages.
 * Version:           1.0.0
 * Requires at least: 6.7
 * Requires PHP:      7.4
 * Requires Plugins:  woocommerce
 * Author:            Khang Le
 * Author URI:        https://github.com/khanglvm
 * License:           GPL-3.0-or-later
 * License URI:       https://www.gnu.org/licenses/gpl-3.0.html
 * Text Domain:       spatialview-3d-ar-for-woocommerce
 * WC requires at least: 9.0
 * WC tested up to:   10.5
 *
 * @package SpatialView
 */

declare(strict_types=1);

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

define( 'SPATIALVIEW_VERSION', '1.0.0' );
define( 'SPATIALVIEW_PLUGIN_FILE', __FILE__ );
define( 'SPATIALVIEW_PLUGIN_DIR', plugin_dir_path( __FILE__ ) );
define( 'SPATIALVIEW_PLUGIN_URL', plugin_dir_url( __FILE__ ) );

spl_autoload_register(
	static function ( string $class_name ): void {
		$prefix = 'SpatialView\\';
		if ( 0 !== strpos( $class_name, $prefix ) ) {
			return;
		}
		$relative = substr( $class_name, strlen( $prefix ) );
		$path     = SPATIALVIEW_PLUGIN_DIR . 'src/' . str_replace( '\\', '/', $relative ) . '.php';
		if ( is_readable( $path ) ) {
			require_once $path;
		}
	}
);

// Declare WooCommerce HPOS (custom_order_tables) and Cart/Checkout Blocks compatibility.
add_action(
	'before_woocommerce_init',
	static function (): void {
		if ( class_exists( \Automattic\WooCommerce\Utilities\FeaturesUtil::class ) ) {
			\Automattic\WooCommerce\Utilities\FeaturesUtil::declare_compatibility(
				'custom_order_tables',
				SPATIALVIEW_PLUGIN_FILE,
				true
			);
			\Automattic\WooCommerce\Utilities\FeaturesUtil::declare_compatibility(
				'cart_checkout_blocks',
				SPATIALVIEW_PLUGIN_FILE,
				true
			);
		}
	}
);

add_action(
	'plugins_loaded',
	static function (): void {
		\SpatialView\Plugin::instance()->init();
	}
);
