<?php
/**
 * Standalone PHP security test harness for SpatialView\Security\ModelUploadValidator.
 * Runs inside WordPress Playground PHP 8.3 WebAssembly runtime.
 */

declare(strict_types=1);

define( 'ABSPATH', '/tmp/' );

class WP_Error {
	public string $code;
	public string $message;

	public function __construct( string $code = '', string $message = '' ) {
		$this->code    = $code;
		$this->message = $message;
	}

	public function get_error_code(): string {
		return $this->code;
	}

	public function get_error_message(): string {
		return $this->message;
	}
}

function is_wp_error( $thing ): bool {
	return $thing instanceof WP_Error;
}

function apply_filters( string $tag, $value ) {
	return $value;
}

function __( string $text, string $domain = '' ): string {
	return $text;
}

require_once '/plugin/src/Security/ModelUploadValidator.php';

use SpatialView\Security\ModelUploadValidator;

$validator = new ModelUploadValidator();
$tmp_dir   = '/tmp/sv-sec-tests';
@mkdir( $tmp_dir, 0777, true );

$results = array();

function assert_case( string $name, $actual, bool $expect_pass, ?string $expect_code = null ): void {
	global $results;
	$passed = $expect_pass
		? ( true === $actual )
		: ( $actual instanceof WP_Error && ( null === $expect_code || $actual->get_error_code() === $expect_code ) );

	$detail = true === $actual ? 'ACCEPTED' : 'REJECTED:' . ( $actual instanceof WP_Error ? $actual->get_error_code() : gettype( $actual ) );
	$results[] = array(
		'name'   => $name,
		'ok'     => $passed,
		'detail' => $detail,
	);
}

function make_glb( array $json_obj, string $bin = '' ): string {
	$json = json_encode( $json_obj, JSON_UNESCAPED_SLASHES );
	$pad  = ( 4 - ( strlen( $json ) % 4 ) ) % 4;
	$json .= str_repeat( ' ', $pad );

	$bin_section = '';
	if ( '' !== $bin ) {
		$bpad = ( 4 - ( strlen( $bin ) % 4 ) ) % 4;
		$bin .= str_repeat( "\x00", $bpad );
		$bin_section = pack( 'VV', strlen( $bin ), 0x004E4942 ) . $bin;
	}

	$total = 12 + 8 + strlen( $json ) + strlen( $bin_section );
	return pack( 'VVVVV', 0x46546C67, 2, $total, strlen( $json ), 0x4E4F534A ) . $json . $bin_section;
}

// 1. Valid Blender-authored GLB files must PASS.
assert_case( 'valid_blender_chair_glb', $validator->validate_glb_file( '/demo/modern-lounge-chair.glb' ), true );
assert_case( 'valid_blender_art_glb', $validator->validate_glb_file( '/demo/framed-gallery-art.glb' ), true );

// 2. Spoofed PHP script renamed to .glb must FAIL (sv_glb_bad_magic).
$spoof_php = $tmp_dir . '/evil.glb';
file_put_contents( $spoof_php, "<?php system(\$_GET['cmd']); ?>" . str_repeat( 'A', 40 ) );
assert_case( 'reject_php_spoof_glb', $validator->validate_glb_file( $spoof_php ), false, 'sv_glb_bad_magic' );

// 3. GLB with external http:// buffer URI (SSRF vector) must FAIL (sv_glb_unsafe_uri).
$ext_uri_glb = $tmp_dir . '/ssrf.glb';
file_put_contents(
	$ext_uri_glb,
	make_glb(
		array(
			'asset'   => array( 'version' => '2.0' ),
			'buffers' => array( array( 'uri' => 'https://attacker.invalid/leak.bin', 'byteLength' => 16 ) ),
		)
	)
);
assert_case( 'reject_external_uri_glb', $validator->validate_glb_file( $ext_uri_glb ), false, 'sv_glb_unsafe_uri' );

// 4. GLB with data:image/svg+xml XSS payload must FAIL (sv_glb_unsafe_uri).
$svg_xss_glb = $tmp_dir . '/svg-xss.glb';
file_put_contents(
	$svg_xss_glb,
	make_glb(
		array(
			'asset'  => array( 'version' => '2.0' ),
			'images' => array( array( 'uri' => 'data:image/svg+xml;base64,PHN2Zz4=' ) ),
		)
	)
);
assert_case( 'reject_svg_data_uri_glb', $validator->validate_glb_file( $svg_xss_glb ), false, 'sv_glb_unsafe_uri' );

// 5. GLB with trailing polyglot garbage (declared length != filesize) must FAIL.
$polyglot_glb = $tmp_dir . '/polyglot.glb';
file_put_contents(
	$polyglot_glb,
	make_glb( array( 'asset' => array( 'version' => '2.0' ) ) ) . '<?php echo 1; ?>'
);
assert_case( 'reject_length_mismatch_polyglot_glb', $validator->validate_glb_file( $polyglot_glb ), false, 'sv_glb_length_mismatch' );

// 6. Valid uncompressed CM_STORE USDZ (#usda 1.0) must PASS.
$valid_usdz = $tmp_dir . '/valid.usdz';
$z = new ZipArchive();
$z->open( $valid_usdz, ZipArchive::CREATE | ZipArchive::OVERWRITE );
$z->addFromString( 'model.usda', "#usda 1.0\n(\n    metersPerUnit = 1\n)\ndef Xform \"Root\" {}\n" );
$z->setCompressionName( 'model.usda', ZipArchive::CM_STORE );
$z->close();
assert_case( 'valid_cm_store_usda_usdz', $validator->validate_usdz_file( $valid_usdz ), true );

// 7. Valid uncompressed CM_STORE USDZ (PXR-USDC) must PASS.
$valid_crate = $tmp_dir . '/valid-crate.usdz';
$z = new ZipArchive();
$z->open( $valid_crate, ZipArchive::CREATE | ZipArchive::OVERWRITE );
$z->addFromString( 'scene.usdc', "PXR-USDC\x00\x08\x00\x00dummycrate" );
$z->setCompressionName( 'scene.usdc', ZipArchive::CM_STORE );
$z->close();
assert_case( 'valid_cm_store_crate_usdz', $validator->validate_usdz_file( $valid_crate ), true );

// 8. Deflate-compressed USDZ must FAIL (sv_usdz_compressed).
$deflated_usdz = $tmp_dir . '/deflated.usdz';
$z = new ZipArchive();
$z->open( $deflated_usdz, ZipArchive::CREATE | ZipArchive::OVERWRITE );
$z->addFromString( 'model.usda', "#usda 1.0\n" . str_repeat( "def Xform \"A\" {}\n", 40 ) );
$z->setCompressionName( 'model.usda', ZipArchive::CM_DEFLATE );
$z->close();
assert_case( 'reject_compressed_usdz', $validator->validate_usdz_file( $deflated_usdz ), false, 'sv_usdz_compressed' );

// 9. Path traversal inside USDZ must FAIL (sv_usdz_path_traversal).
$trav_usdz = $tmp_dir . '/traversal.usdz';
$z = new ZipArchive();
$z->open( $trav_usdz, ZipArchive::CREATE | ZipArchive::OVERWRITE );
$z->addFromString( '../evil.php', '<?php phpinfo(); ?>' );
$z->setCompressionName( '../evil.php', ZipArchive::CM_STORE );
$z->close();
assert_case( 'reject_path_traversal_usdz', $validator->validate_usdz_file( $trav_usdz ), false, 'sv_usdz_path_traversal' );

// 10. Disallowed extension (.php) inside USDZ must FAIL (sv_usdz_disallowed_ext).
$php_in_usdz = $tmp_dir . '/shell.usdz';
$z = new ZipArchive();
$z->open( $php_in_usdz, ZipArchive::CREATE | ZipArchive::OVERWRITE );
$z->addFromString( 'shell.php', '<?php echo 1; ?>' );
$z->setCompressionName( 'shell.php', ZipArchive::CM_STORE );
$z->close();
assert_case( 'reject_disallowed_ext_usdz', $validator->validate_usdz_file( $php_in_usdz ), false, 'sv_usdz_disallowed_ext' );

// 11. Fake non-ZIP renamed to .usdz must FAIL (sv_usdz_bad_magic).
$fake_usdz = $tmp_dir . '/fake.usdz';
file_put_contents( $fake_usdz, str_repeat( 'NOT_A_ZIP_ARCHIVE', 4 ) );
assert_case( 'reject_non_zip_usdz', $validator->validate_usdz_file( $fake_usdz ), false, 'sv_usdz_bad_magic' );

echo json_encode( $results, JSON_PRETTY_PRINT ) . "\n";

$failed = array_filter( $results, static fn( array $r ): bool => ! $r['ok'] );
exit( count( $failed ) > 0 ? 1 : 0 );
