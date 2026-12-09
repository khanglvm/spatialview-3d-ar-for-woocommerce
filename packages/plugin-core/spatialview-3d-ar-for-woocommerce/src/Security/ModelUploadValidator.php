<?php
/**
 * Strict binary magic-byte upload validator for .glb and .usdz 3D assets.
 *
 * Enforces four security gates:
 *   1. Capability and file-size limits (15 MB .glb, 20 MB .usdz by default).
 *   2. Binary .glb validation: glTF v2 header, exact declared length, JSON chunk 0,
 *      and rejection of external buffer/image URIs or SVG/HTML data URIs.
 *   3. Binary .usdz validation: ZIP magic, ZipArchive read-only inspection, CM_STORE
 *      uncompressed requirement, zip-bomb cap, path-traversal block, extension allowlist,
 *      and PXR-USDC / #usda 1.0 header verification.
 *   4. Canonical MIME mapping (model/gltf-binary and model/vnd.usdz+zip).
 *
 * @package SpatialView\Security
 */

declare(strict_types=1);

namespace SpatialView\Security;

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

final class ModelUploadValidator {

	public const MIME_GLB  = 'model/gltf-binary';
	public const MIME_USDZ = 'model/vnd.usdz+zip';

	public const MAX_GLB_BYTES        = 15728640; // 15 MB.
	public const MAX_USDZ_BYTES       = 20971520; // 20 MB.
	public const MAX_GLB_JSON_BYTES   = 2097152;  // 2 MB.
	public const MAX_USDZ_ENTRIES     = 64;
	public const MAX_USDZ_UNPACKED    = 52428800; // 50 MB.

	private const ALLOWED_USDZ_EXTENSIONS = array(
		'usdc',
		'usda',
		'usd',
		'png',
		'jpg',
		'jpeg',
		'webp',
		'exr',
	);

	private const ALLOWED_GLB_DATA_MIMES = array(
		'image/png',
		'image/jpeg',
		'image/webp',
		'image/ktx2',
		'application/octet-stream',
		'application/gltf-buffer',
	);

	public function register(): void {
		add_filter( 'upload_mimes', array( $this, 'allow_3d_mimes' ) );
		add_filter( 'wp_check_filetype_and_ext', array( $this, 'check_filetype_and_ext' ), 10, 5 );
		add_filter( 'wp_handle_upload_prefilter', array( $this, 'prefilter_upload' ) );
	}

	/**
	 * @param array<string, string> $mimes Existing MIME map.
	 * @return array<string, string>
	 */
	public function allow_3d_mimes( array $mimes ): array {
		if ( current_user_can( 'upload_files' ) ) {
			$mimes['glb']  = self::MIME_GLB;
			$mimes['usdz'] = self::MIME_USDZ;
		}
		return $mimes;
	}

	/**
	 * @param array<string, mixed> $data     Filetype check result.
	 * @param string               $file     Temp file path.
	 * @param string               $filename Original filename.
	 * @param array<string,string> $mimes    Allowed MIME types.
	 * @param string|false         $real_mime Detected MIME.
	 * @return array<string, mixed>
	 */
	public function check_filetype_and_ext(
		array $data,
		string $file,
		string $filename,
		?array $mimes,
		$real_mime = false
	): array {
		$ext = strtolower( (string) pathinfo( $filename, PATHINFO_EXTENSION ) );
		if ( 'glb' !== $ext && 'usdz' !== $ext ) {
			return $data;
		}

		if ( ! current_user_can( 'upload_files' ) ) {
			$data['ext']  = false;
			$data['type'] = false;
			return $data;
		}

		$result = 'glb' === $ext
			? $this->validate_glb_file( $file )
			: $this->validate_usdz_file( $file );

		if ( true === $result ) {
			$data['ext']  = $ext;
			$data['type'] = 'glb' === $ext ? self::MIME_GLB : self::MIME_USDZ;
		} else {
			$data['ext']  = false;
			$data['type'] = false;
		}

		return $data;
	}

	/**
	 * @param array<string, mixed> $file Upload array from WordPress.
	 * @return array<string, mixed>
	 */
	public function prefilter_upload( array $file ): array {
		$name = isset( $file['name'] ) ? (string) $file['name'] : '';
		$ext  = strtolower( (string) pathinfo( $name, PATHINFO_EXTENSION ) );
		if ( 'glb' !== $ext && 'usdz' !== $ext ) {
			return $file;
		}

		if ( ! current_user_can( 'upload_files' ) ) {
			$file['error'] = __( 'You do not have permission to upload 3D model files.', 'spatialview-3d-ar-for-woocommerce' );
			return $file;
		}

		$tmp_path = isset( $file['tmp_name'] ) ? (string) $file['tmp_name'] : '';
		$result   = 'glb' === $ext
			? $this->validate_glb_file( $tmp_path )
			: $this->validate_usdz_file( $tmp_path );

		if ( is_wp_error( $result ) ) {
			$file['error'] = $result->get_error_message();
		}

		return $file;
	}

	/**
	 * Strictly validates a binary .glb (glTF 2.0) file.
	 *
	 * @param string $path Absolute path to file on disk.
	 * @return true|\WP_Error
	 */
	public function validate_glb_file( string $path ) {
		if ( ! is_readable( $path ) || ! is_file( $path ) ) {
			return new \WP_Error( 'sv_glb_unreadable', 'Unable to read GLB file.' );
		}

		$size = filesize( $path );
		if ( false === $size || $size < 20 ) {
			return new \WP_Error( 'sv_glb_too_small', 'GLB file is truncated or invalid.' );
		}

		$max_bytes = (int) apply_filters( 'spatialview_max_glb_bytes', self::MAX_GLB_BYTES );
		if ( $size > $max_bytes ) {
			return new \WP_Error( 'sv_glb_too_large', 'GLB file exceeds maximum allowed size.' );
		}

		$fh = fopen( $path, 'rb' );
		if ( false === $fh ) {
			return new \WP_Error( 'sv_glb_open_failed', 'Unable to open GLB file.' );
		}

		try {
			$header = fread( $fh, 20 );
			if ( false === $header || strlen( $header ) < 20 ) {
				return new \WP_Error( 'sv_glb_short_header', 'GLB header is incomplete.' );
			}

			$fields = unpack( 'Vmagic/Vversion/Vlength/VchunkLen/VchunkType', $header );
			if ( false === $fields ) {
				return new \WP_Error( 'sv_glb_unpack_failed', 'Failed to parse GLB header.' );
			}

			// Magic bytes: "glTF" (0x46546C67 little-endian).
			if ( 0x46546C67 !== $fields['magic'] ) {
				return new \WP_Error( 'sv_glb_bad_magic', 'Invalid GLB magic bytes.' );
			}

			if ( 2 !== $fields['version'] ) {
				return new \WP_Error( 'sv_glb_bad_version', 'Only glTF binary version 2 is permitted.' );
			}

			if ( $fields['length'] !== $size ) {
				return new \WP_Error( 'sv_glb_length_mismatch', 'GLB declared length does not match file size.' );
			}

			// Chunk 0 type must be "JSON" (0x4E4F534A little-endian).
			if ( 0x4E4F534A !== $fields['chunkType'] ) {
				return new \WP_Error( 'sv_glb_missing_json', 'GLB first chunk must be JSON.' );
			}

			$json_len = (int) $fields['chunkLen'];
			if ( $json_len <= 0 || $json_len > self::MAX_GLB_JSON_BYTES || ( 20 + $json_len ) > $size ) {
				return new \WP_Error( 'sv_glb_invalid_json_len', 'GLB JSON chunk length is out of bounds.' );
			}

			$json_raw = fread( $fh, $json_len );
			if ( false === $json_raw || strlen( $json_raw ) !== $json_len ) {
				return new \WP_Error( 'sv_glb_json_read_failed', 'Failed to read GLB JSON chunk.' );
			}

			$gltf = json_decode( $json_raw, true );
			if ( ! is_array( $gltf ) || ! isset( $gltf['asset']['version'] ) ) {
				return new \WP_Error( 'sv_glb_invalid_json', 'GLB JSON chunk is malformed.' );
			}

			// Reject external URIs and dangerous data URIs in buffers and images.
			foreach ( array( 'buffers', 'images' ) as $section ) {
				if ( empty( $gltf[ $section ] ) || ! is_array( $gltf[ $section ] ) ) {
					continue;
				}
				foreach ( $gltf[ $section ] as $item ) {
					if ( ! is_array( $item ) || ! isset( $item['uri'] ) ) {
						continue;
					}
					$uri = trim( (string) $item['uri'] );
					if ( '' === $uri ) {
						continue;
					}
					if ( ! $this->is_safe_glb_uri( $uri ) ) {
						return new \WP_Error(
							'sv_glb_unsafe_uri',
							'GLB files must be self-contained and may not reference external or active URIs.'
						);
					}
				}
			}
		} finally {
			fclose( $fh );
		}

		return true;
	}

	private function is_safe_glb_uri( string $uri ): bool {
		// Disallow any path traversal or external network/file schemes.
		if ( 0 !== stripos( $uri, 'data:' ) ) {
			return false;
		}
		if ( false !== strpos( $uri, '..' ) ) {
			return false;
		}
		if ( ! preg_match( '/^data:([a-z0-9.+-]+\/[a-z0-9.+-]+)(;base64)?,/i', $uri, $matches ) ) {
			return false;
		}
		$mime = strtolower( $matches[1] );
		return in_array( $mime, self::ALLOWED_GLB_DATA_MIMES, true );
	}

	/**
	 * Strictly validates an Apple AR Quick Look .usdz archive.
	 *
	 * @param string $path Absolute path to file on disk.
	 * @return true|\WP_Error
	 */
	public function validate_usdz_file( string $path ) {
		if ( ! is_readable( $path ) || ! is_file( $path ) ) {
			return new \WP_Error( 'sv_usdz_unreadable', 'Unable to read USDZ file.' );
		}

		$size = filesize( $path );
		if ( false === $size || $size < 30 ) {
			return new \WP_Error( 'sv_usdz_too_small', 'USDZ archive is truncated or invalid.' );
		}

		$max_bytes = (int) apply_filters( 'spatialview_max_usdz_bytes', self::MAX_USDZ_BYTES );
		if ( $size > $max_bytes ) {
			return new \WP_Error( 'sv_usdz_too_large', 'USDZ file exceeds maximum allowed size.' );
		}

		$fh = fopen( $path, 'rb' );
		if ( false === $fh ) {
			return new \WP_Error( 'sv_usdz_open_failed', 'Unable to open USDZ file.' );
		}
		$magic = fread( $fh, 4 );
		fclose( $fh );

		if ( "PK\x03\x04" !== $magic ) {
			return new \WP_Error( 'sv_usdz_bad_magic', 'Invalid USDZ ZIP header.' );
		}

		if ( ! class_exists( \ZipArchive::class ) ) {
			return new \WP_Error( 'sv_usdz_no_zip', 'PHP ZipArchive extension is required to validate USDZ files.' );
		}

		$zip    = new \ZipArchive();
		$opened = $zip->open( $path, \ZipArchive::RDONLY );
		if ( true !== $opened ) {
			return new \WP_Error( 'sv_usdz_corrupt_zip', 'USDZ archive could not be opened.' );
		}

		try {
			$count = $zip->numFiles;
			if ( $count < 1 || $count > self::MAX_USDZ_ENTRIES ) {
				return new \WP_Error( 'sv_usdz_entry_count', 'USDZ archive entry count is out of allowed bounds.' );
			}

			$total_unpacked = 0;
			$found_usd      = false;
			$usd_valid      = false;

			for ( $i = 0; $i < $count; $i++ ) {
				$stat = $zip->statIndex( $i );
				if ( false === $stat ) {
					return new \WP_Error( 'sv_usdz_stat_failed', 'Failed to inspect USDZ entry.' );
				}

				$entry_name = (string) $stat['name'];

				// Block path traversal and absolute paths.
				if (
					'' === $entry_name ||
					0 === strpos( $entry_name, '/' ) ||
					false !== strpos( $entry_name, '\\' ) ||
					false !== strpos( $entry_name, '..' )
				) {
					return new \WP_Error( 'sv_usdz_path_traversal', 'USDZ contains an unsafe entry path.' );
				}

				// Reject encrypted entries.
				if ( isset( $stat['encryption_method'] ) && \ZipArchive::EM_NONE !== (int) $stat['encryption_method'] ) {
					return new \WP_Error( 'sv_usdz_encrypted', 'Encrypted USDZ archives are not allowed.' );
				}

				// Apple USDZ specification requires uncompressed CM_STORE (method 0).
				if ( \ZipArchive::CM_STORE !== (int) $stat['comp_method'] ) {
					return new \WP_Error( 'sv_usdz_compressed', 'USDZ entries must be uncompressed (CM_STORE).' );
				}

				$total_unpacked += (int) $stat['size'];
				if ( $total_unpacked > self::MAX_USDZ_UNPACKED ) {
					return new \WP_Error( 'sv_usdz_zip_bomb', 'USDZ uncompressed size exceeds safety ceiling.' );
				}

				// Allow clean directory markers inside archive.
				if ( '/' === substr( $entry_name, -1 ) ) {
					continue;
				}

				$ext = strtolower( (string) pathinfo( $entry_name, PATHINFO_EXTENSION ) );
				if ( ! in_array( $ext, self::ALLOWED_USDZ_EXTENSIONS, true ) ) {
					return new \WP_Error( 'sv_usdz_disallowed_ext', 'USDZ contains a disallowed file extension.' );
				}

				if ( ! $found_usd && in_array( $ext, array( 'usdc', 'usda', 'usd' ), true ) ) {
					$found_usd = true;
					$stream    = $zip->getStream( $entry_name );
					if ( false !== $stream ) {
						$head = fread( $stream, 16 );
						fclose( $stream );
						if (
							is_string( $head ) &&
							( 0 === strpos( $head, 'PXR-USDC' ) || 0 === strpos( $head, '#usda 1.0' ) )
						) {
							$usd_valid = true;
						}
					}
				}
			}

			if ( ! $found_usd || ! $usd_valid ) {
				return new \WP_Error( 'sv_usdz_missing_usd', 'USDZ archive lacks a valid PXR-USDC or #usda 1.0 scene.' );
			}
		} finally {
			$zip->close();
		}

		return true;
	}
}
