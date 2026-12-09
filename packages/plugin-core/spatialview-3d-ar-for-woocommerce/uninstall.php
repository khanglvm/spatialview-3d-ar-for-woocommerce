<?php
/**
 * Clean uninstall routine for SpatialView 3D & AR for WooCommerce.
 *
 * @package SpatialView
 */

declare(strict_types=1);

if ( ! defined( 'WP_UNINSTALL_PLUGIN' ) ) {
	exit;
}

delete_option( 'spatialview_settings' );
delete_option( 'spatialview_version' );
