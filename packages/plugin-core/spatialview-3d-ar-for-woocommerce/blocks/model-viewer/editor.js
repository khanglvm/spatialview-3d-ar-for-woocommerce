(function (blocks, element, blockEditor, components) {
  var el = element.createElement;
  var InspectorControls = blockEditor.InspectorControls;
  var useBlockProps = blockEditor.useBlockProps;
  var PanelBody = components.PanelBody;
  var TextControl = components.TextControl;
  var SelectControl = components.SelectControl;

  blocks.registerBlockType('spatialview/model-viewer', {
    edit: function (props) {
      var attrs = props.attributes;
      var blockProps = useBlockProps({
        style: {
          border: '1px solid #dcdcde',
          borderRadius: '10px',
          padding: '20px',
          background: '#f4f3ef',
          textAlign: 'center',
        },
      });

      return el(
        element.Fragment,
        null,
        el(
          InspectorControls,
          null,
          el(
            PanelBody,
            { title: '3D & AR Asset Settings', initialOpen: true },
            el(TextControl, {
              label: 'Title',
              value: attrs.title || '',
              onChange: function (val) {
                props.setAttributes({ title: val });
              },
            }),
            el(TextControl, {
              label: 'GLB Model URL',
              value: attrs.glbUrl || '',
              onChange: function (val) {
                props.setAttributes({ glbUrl: val });
              },
            }),
            el(TextControl, {
              label: 'Static USDZ URL (optional)',
              value: attrs.usdzUrl || '',
              onChange: function (val) {
                props.setAttributes({ usdzUrl: val });
              },
            }),
            el(TextControl, {
              label: 'WebP Poster URL',
              value: attrs.posterUrl || '',
              onChange: function (val) {
                props.setAttributes({ posterUrl: val });
              },
            }),
            el(SelectControl, {
              label: 'AR Placement',
              value: attrs.placement || 'floor',
              options: [
                { label: 'Floor (horizontal)', value: 'floor' },
                { label: 'Wall (vertical)', value: 'wall' },
              ],
              onChange: function (val) {
                props.setAttributes({ placement: val });
              },
            })
          )
        ),
        el(
          'div',
          blockProps,
          attrs.posterUrl
            ? el('img', {
                src: attrs.posterUrl,
                alt: attrs.title || '3D model poster',
                style: { maxWidth: '320px', width: '100%', height: 'auto', borderRadius: '8px' },
              })
            : null,
          el(
            'p',
            { style: { margin: '10px 0 0', fontWeight: 600 } },
            attrs.glbUrl ? attrs.title || 'SpatialView 3D & AR Viewer' : 'Set a GLB Model URL in Block Settings'
          )
        )
      );
    },
    save: function () {
      return null;
    },
  });
})(window.wp.blocks, window.wp.element, window.wp.blockEditor, window.wp.components);
