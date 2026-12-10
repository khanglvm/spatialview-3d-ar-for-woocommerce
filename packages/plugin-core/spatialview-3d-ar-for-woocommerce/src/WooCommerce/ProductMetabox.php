<?php
/**
 * WooCommerce Product Data Metabox for 3D & AR configuration.
 * Uses WooCommerce CRUD ($product->get_meta / update_meta_data) for HPOS compliance.
 *
 * @package SpatialView\WooCommerce
 */

declare(strict_types=1);

namespace SpatialView\WooCommerce;

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

final class ProductMetabox {

	private const NONCE_ACTION = 'spatialview_save_product_meta';
	private const NONCE_FIELD  = '_spatialview_meta_nonce';

	public function register(): void {
		add_filter( 'woocommerce_product_data_tabs', array( $this, 'add_product_tab' ) );
		add_action( 'woocommerce_product_data_panels', array( $this, 'render_product_panel' ) );
		add_action( 'woocommerce_admin_process_product_object', array( $this, 'save_product_meta' ) );
	}

	/**
	 * @param array<string, mixed> $tabs Existing WooCommerce tabs.
	 * @return array<string, mixed>
	 */
	public function add_product_tab( array $tabs ): array {
		$tabs['spatialview_3d'] = array(
			'label'    => __( '3D & AR', 'spatialview-3d-ar-for-woocommerce' ),
			'target'   => 'spatialview_product_data',
			'class'    => array(),
			'priority' => 65,
		);
		return $tabs;
	}

	public function render_product_panel(): void {
		global $post;
		if ( ! $post instanceof \WP_Post || ! function_exists( 'wc_get_product' ) ) {
			return;
		}
		$product = wc_get_product( $post->ID );
		if ( ! $product ) {
			return;
		}

		$glb_url       = (string) $product->get_meta( '_sv_glb_url', true );
		$usdz_url      = (string) $product->get_meta( '_sv_usdz_url', true );
		$poster_url    = (string) $product->get_meta( '_sv_poster_url', true );
		$placement     = (string) $product->get_meta( '_sv_placement', true ) ?: 'floor';
		$ar_scale      = (string) $product->get_meta( '_sv_ar_scale', true ) ?: 'fixed';
		$dims_json     = (string) $product->get_meta( '_sv_dimensions_json', true );
		$swatches_json = (string) $product->get_meta( '_sv_swatches_json', true );
		$dims          = json_decode( $dims_json, true );
		if ( ! is_array( $dims ) ) {
			$dims = array();
		}

		echo '<div id="spatialview_product_data" class="panel woocommerce_options_panel">';
		wp_nonce_field( self::NONCE_ACTION, self::NONCE_FIELD );

		echo '<div class="options_group">';
		woocommerce_wp_text_input(
			array(
				'id'          => '_sv_glb_url',
				'label'       => __( 'GLB Model URL', 'spatialview-3d-ar-for-woocommerce' ),
				'placeholder' => 'https://.../model.glb',
				'value'       => $glb_url,
				'type'        => 'url',
			)
		);
		woocommerce_wp_text_input(
			array(
				'id'          => '_sv_usdz_url',
				'label'       => __( 'Static USDZ URL (optional)', 'spatialview-3d-ar-for-woocommerce' ),
				'placeholder' => 'https://.../model.usdz',
				'value'       => $usdz_url,
				'type'        => 'url',
			)
		);
		woocommerce_wp_text_input(
			array(
				'id'          => '_sv_poster_url',
				'label'       => __( 'WebP Poster URL', 'spatialview-3d-ar-for-woocommerce' ),
				'placeholder' => 'https://.../poster.webp',
				'value'       => $poster_url,
				'type'        => 'url',
			)
		);
		woocommerce_wp_select(
			array(
				'id'      => '_sv_placement',
				'label'   => __( 'AR Placement', 'spatialview-3d-ar-for-woocommerce' ),
				'value'   => $placement,
				'options' => array(
					'floor' => __( 'Floor (horizontal)', 'spatialview-3d-ar-for-woocommerce' ),
					'wall'  => __( 'Wall (vertical)', 'spatialview-3d-ar-for-woocommerce' ),
				),
			)
		);
		woocommerce_wp_select(
			array(
				'id'      => '_sv_ar_scale',
				'label'   => __( 'AR Scale Lock', 'spatialview-3d-ar-for-woocommerce' ),
				'value'   => $ar_scale,
				'options' => array(
					'fixed' => __( 'True physical scale (locked)', 'spatialview-3d-ar-for-woocommerce' ),
					'auto'  => __( 'Allow pinch resize', 'spatialview-3d-ar-for-woocommerce' ),
				),
			)
		);
		echo '</div>';

		echo '<div class="options_group">';
		woocommerce_wp_text_input(
			array(
				'id'    => '_sv_dim_width',
				'label' => __( 'Width (cm)', 'spatialview-3d-ar-for-woocommerce' ),
				'value' => isset( $dims['widthCm'] ) ? (string) $dims['widthCm'] : '',
				'type'  => 'number',
				'custom_attributes' => array( 'step' => '0.1', 'min' => '0' ),
			)
		);
		woocommerce_wp_text_input(
			array(
				'id'    => '_sv_dim_height',
				'label' => __( 'Height (cm)', 'spatialview-3d-ar-for-woocommerce' ),
				'value' => isset( $dims['heightCm'] ) ? (string) $dims['heightCm'] : '',
				'type'  => 'number',
				'custom_attributes' => array( 'step' => '0.1', 'min' => '0' ),
			)
		);
		woocommerce_wp_text_input(
			array(
				'id'    => '_sv_dim_depth',
				'label' => __( 'Depth (cm)', 'spatialview-3d-ar-for-woocommerce' ),
				'value' => isset( $dims['depthCm'] ) ? (string) $dims['depthCm'] : '',
				'type'  => 'number',
				'custom_attributes' => array( 'step' => '0.1', 'min' => '0' ),
			)
		);
		woocommerce_wp_textarea_input(
			array(
				'id'          => '_sv_swatches_json',
				'label'       => __( 'Material Swatches JSON', 'spatialview-3d-ar-for-woocommerce' ),
				'placeholder' => '[{"id":"warm-walnut","label":"Warm Walnut","variantName":"Warm Walnut","color":"#6a442a"}]',
				'value'       => $swatches_json,
			)
		);
		echo '</div>';
		echo '</div>';
	}

	/**
	 * @param \WC_Product $product WooCommerce product object.
	 */
	public function save_product_meta( \WC_Product $product ): void {
		if ( ! isset( $_POST[ self::NONCE_FIELD ] ) ) {
			return;
		}
		$nonce = sanitize_text_field( wp_unslash( $_POST[ self::NONCE_FIELD ] ) );
		if ( ! wp_verify_nonce( $nonce, self::NONCE_ACTION ) ) {
			return;
		}
		if ( ! current_user_can( 'edit_post', $product->get_id() ) ) {
			return;
		}

		$glb_url    = isset( $_POST['_sv_glb_url'] ) ? esc_url_raw( wp_unslash( $_POST['_sv_glb_url'] ) ) : '';
		$usdz_url   = isset( $_POST['_sv_usdz_url'] ) ? esc_url_raw( wp_unslash( $_POST['_sv_usdz_url'] ) ) : '';
		$poster_url = isset( $_POST['_sv_poster_url'] ) ? esc_url_raw( wp_unslash( $_POST['_sv_poster_url'] ) ) : '';
		$placement  = ( isset( $_POST['_sv_placement'] ) && 'wall' === sanitize_key( wp_unslash( $_POST['_sv_placement'] ) ) ) ? 'wall' : 'floor';
		$ar_scale   = ( isset( $_POST['_sv_ar_scale'] ) && 'auto' === sanitize_key( wp_unslash( $_POST['_sv_ar_scale'] ) ) ) ? 'auto' : 'fixed';

		$dims = array(
			'widthCm'  => isset( $_POST['_sv_dim_width'] ) ? (float) sanitize_text_field( wp_unslash( $_POST['_sv_dim_width'] ) ) : 0.0,
			'heightCm' => isset( $_POST['_sv_dim_height'] ) ? (float) sanitize_text_field( wp_unslash( $_POST['_sv_dim_height'] ) ) : 0.0,
			'depthCm'  => isset( $_POST['_sv_dim_depth'] ) ? (float) sanitize_text_field( wp_unslash( $_POST['_sv_dim_depth'] ) ) : 0.0,
		);

		$swatches_raw   = isset( $_POST['_sv_swatches_json'] ) ? sanitize_textarea_field( wp_unslash( $_POST['_sv_swatches_json'] ) ) : '';
		$swatches_clean = self::sanitize_swatches_json( $swatches_raw );

		$product->update_meta_data( '_sv_glb_url', $glb_url );
		$product->update_meta_data( '_sv_usdz_url', $usdz_url );
		$product->update_meta_data( '_sv_poster_url', $poster_url );
		$product->update_meta_data( '_sv_placement', $placement );
		$product->update_meta_data( '_sv_ar_scale', $ar_scale );
		$product->update_meta_data( '_sv_dimensions_json', wp_json_encode( $dims ) ?: '' );
		$product->update_meta_data( '_sv_swatches_json', $swatches_clean );
		$product->update_meta_data( '_sv_has_3d', '' !== $glb_url ? 'yes' : 'no' );
	}

	public static function sanitize_swatches_json( string $raw ): string {
		$trimmed = trim( $raw );
		if ( '' === $trimmed ) {
			return '';
		}
		$decoded = json_decode( $trimmed, true );
		if ( ! is_array( $decoded ) ) {
			return '';
		}
		$out = array();
		foreach ( $decoded as $entry ) {
			if ( ! is_array( $entry ) || empty( $entry['variantName'] ) ) {
				continue;
			}
			$label = sanitize_text_field( (string) ( $entry['label'] ?? $entry['variantName'] ) );
			$vname = sanitize_text_field( (string) $entry['variantName'] );
			$id    = sanitize_title( (string) ( $entry['id'] ?? $vname ) );
			$color = sanitize_hex_color( (string) ( $entry['color'] ?? '#8a857d' ) ) ?: '#8a857d';
			$out[] = array(
				'id'          => $id,
				'label'       => $label,
				'variantName' => $vname,
				'color'       => $color,
			);
		}
		return wp_json_encode( $out ) ?: '';
	}
}
