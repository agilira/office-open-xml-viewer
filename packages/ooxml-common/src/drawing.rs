//! Shared DrawingML non-visual-properties helpers (`cNvPr` / `docPr`).
//!
//! Every OOXML host embeds the same DrawingML non-visual drawing properties
//! (ECMA-376 §20.1.2.2.8 `CT_NonVisualDrawingProps`, exposed as `<*:cNvPr>` in
//! pptx/xlsx drawings and as `<wp:docPr>` on a WordprocessingML `<wp:inline>` /
//! `<wp:anchor>`). Its `hidden` attribute (`xsd:boolean`, default `false`)
//! marks a drawing object that must **not** be rendered. This predicate is the
//! single source of truth for reading that flag across the three parsers.

use roxmltree::Node;

/// Parse an `xsd:boolean` attribute value. Per the W3C XML Schema lexical
/// space, the four valid literals are `true` / `false` / `1` / `0`; any other
/// text is not a valid boolean and yields `None` (callers apply the schema
/// default themselves). Surrounding whitespace is tolerated.
pub fn parse_xsd_bool(value: &str) -> Option<bool> {
    match value.trim() {
        "true" | "1" => Some(true),
        "false" | "0" => Some(false),
        _ => None,
    }
}

/// True when a DrawingML non-visual-properties node
/// (`<*:cNvPr>` or `<wp:docPr>`) carries `hidden` set to a truthy
/// `xsd:boolean` (§20.1.2.2.8 / §20.4.2.5). Absent or `false`/`0` → not hidden
/// (the schema default). A hidden drawing object is not rendered.
pub fn nv_props_hidden(nv_props: Node) -> bool {
    nv_props
        .attribute("hidden")
        .and_then(parse_xsd_bool)
        .unwrap_or(false)
}

/// One DrawingML group-transform step (ECMA-376 §20.1.7.5 and Annex L
/// §L.4.7.4): child bounding box, parent bounding box, then flip and rotation.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct DrawingGroupSpec {
    pub off_x: f64,
    pub off_y: f64,
    pub ext_x: f64,
    pub ext_y: f64,
    pub child_off_x: f64,
    pub child_off_y: f64,
    pub child_ext_x: f64,
    pub child_ext_y: f64,
    pub rotation_degrees: f64,
    pub flip_h: bool,
    pub flip_v: bool,
}

/// Cumulative DrawingML group hierarchy. Annex L §L.4.7.4–§L.4.7.6 requires
/// two related representations: scale/flip/rotation for the leaf's effective
/// geometry, and a matrix that is applied to the leaf's original centre to
/// determine translation.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct DrawingGroupTransform {
    pub scale_x: f64,
    pub scale_y: f64,
    pub rotation_degrees: f64,
    pub flip_h: bool,
    pub flip_v: bool,
    m11: f64,
    m12: f64,
    m21: f64,
    m22: f64,
    tx: f64,
    ty: f64,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct DrawingRect {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    pub rotation_degrees: f64,
    pub flip_h: bool,
    pub flip_v: bool,
}

/// Compose the orientation terms from the Annex L transform matrices.
///
/// A reflection reverses rotation direction (`F × R(θ) = R(-θ) × F`), while
/// two reflections preserve it. The parent reflection must therefore be
/// applied to the child's authored rotation before the angles are combined.
fn compose_rotation(
    parent_rotation: f64,
    parent_flip_h: bool,
    parent_flip_v: bool,
    child_rotation: f64,
) -> f64 {
    let child_direction = if parent_flip_h ^ parent_flip_v {
        -1.0
    } else {
        1.0
    };
    parent_rotation + child_direction * child_rotation
}

/// Whether Office stores the box of an object with this `a:xfrm` rotation and
/// these flips as it stands after a quarter turn: same centre, width and height
/// exchanged. Spreadsheet anchors (ECMA-376 §20.5.2.1, §20.5.2.24, §20.5.2.33)
/// hold that box, and a stretched group stretches it.
///
/// The standard does not say so. The ranges are [45, 135) and [225, 315)
/// degrees, as in LibreOffice's import, and the angle counts reversed when
/// exactly one flip is set: measured by the upstream library in Excel for Windows
/// with 375 shapes, pictures, connectors and groups in all three anchor kinds.
pub fn stores_turned_box(rotation_degrees: f64, flip_h: bool, flip_v: bool) -> bool {
    let angle = if flip_h != flip_v {
        -rotation_degrees
    } else {
        rotation_degrees
    };
    (45.0..135.0).contains(&angle.rem_euclid(180.0))
}

impl DrawingGroupTransform {
    pub const IDENTITY: Self = Self {
        scale_x: 1.0,
        scale_y: 1.0,
        rotation_degrees: 0.0,
        flip_h: false,
        flip_v: false,
        m11: 1.0,
        m12: 0.0,
        m21: 0.0,
        m22: 1.0,
        tx: 0.0,
        ty: 0.0,
    };

    pub fn from_group(spec: DrawingGroupSpec) -> Self {
        let scale_x = if spec.child_ext_x != 0.0 {
            spec.ext_x / spec.child_ext_x
        } else {
            1.0
        };
        let scale_y = if spec.child_ext_y != 0.0 {
            spec.ext_y / spec.child_ext_y
        } else {
            1.0
        };
        let radians = spec.rotation_degrees.to_radians();
        let cos = radians.cos();
        let sin = radians.sin();
        let fx = if spec.flip_h { -1.0 } else { 1.0 };
        let fy = if spec.flip_v { -1.0 } else { 1.0 };
        let m11 = cos * fx * scale_x;
        let m12 = -sin * fy * scale_y;
        let m21 = sin * fx * scale_x;
        let m22 = cos * fy * scale_y;
        let center_x = spec.off_x + spec.ext_x / 2.0;
        let center_y = spec.off_y + spec.ext_y / 2.0;
        let scaled_origin_x = spec.off_x - spec.child_off_x * scale_x;
        let scaled_origin_y = spec.off_y - spec.child_off_y * scale_y;
        let dx = scaled_origin_x - center_x;
        let dy = scaled_origin_y - center_y;
        let tx = center_x + cos * fx * dx - sin * fy * dy;
        let ty = center_y + sin * fx * dx + cos * fy * dy;
        Self {
            scale_x,
            scale_y,
            rotation_degrees: spec.rotation_degrees,
            flip_h: spec.flip_h,
            flip_v: spec.flip_v,
            m11,
            m12,
            m21,
            m22,
            tx,
            ty,
        }
    }

    /// The transform for the children of a group that lies in this one. The
    /// nested group is placed as any other child, so its own turn decides which
    /// factor stretches which side; its children then follow its placed box.
    pub fn compose_group(self, spec: DrawingGroupSpec) -> Self {
        let placed = self.apply_rect(DrawingRect {
            x: spec.off_x,
            y: spec.off_y,
            width: spec.ext_x,
            height: spec.ext_y,
            rotation_degrees: spec.rotation_degrees,
            flip_h: spec.flip_h,
            flip_v: spec.flip_v,
        });
        // A missing child extent is that of the group itself.
        let child_ext = |child: f64, own: f64| if child == 0.0 { own } else { child };
        Self::from_group(DrawingGroupSpec {
            off_x: placed.x,
            off_y: placed.y,
            ext_x: placed.width,
            ext_y: placed.height,
            child_off_x: spec.child_off_x,
            child_off_y: spec.child_off_y,
            child_ext_x: child_ext(spec.child_ext_x, spec.ext_x),
            child_ext_y: child_ext(spec.child_ext_y, spec.ext_y),
            rotation_degrees: placed.rotation_degrees,
            flip_h: placed.flip_h,
            flip_v: placed.flip_v,
        })
    }

    /// The factors that stretch the width and the height of a child.
    ///
    /// Annex L §L.4.7.4 scales a child on its authored axes. Office stretches
    /// the box it stores, which is the turned one in the ranges of
    /// [`stores_turned_box`]: the width then takes the vertical factor. Seen in
    /// Word output for directly grouped children at 90 degrees, and measured by
    /// the upstream library in Office for Windows for 178 children of stretched,
    /// turned and nested groups, in DOCX and PPTX alike. The PPTX and PPT readers apply
    /// nested groups one at a time, innermost first, which is another result
    /// only for a nested group turned by other than a quarter turn.
    pub fn child_scale(self, rotation_degrees: f64, flip_h: bool, flip_v: bool) -> (f64, f64) {
        if stores_turned_box(rotation_degrees, flip_h, flip_v) {
            (self.scale_y, self.scale_x)
        } else {
            (self.scale_x, self.scale_y)
        }
    }

    pub fn map_point(self, x: f64, y: f64) -> (f64, f64) {
        (
            self.m11 * x + self.m12 * y + self.tx,
            self.m21 * x + self.m22 * y + self.ty,
        )
    }

    /// Apply the Annex L nested-transform rendering procedure to a leaf's
    /// authored bounding box and own rotation/flip.
    pub fn apply_rect(self, rect: DrawingRect) -> DrawingRect {
        let (center_x, center_y) =
            self.map_point(rect.x + rect.width / 2.0, rect.y + rect.height / 2.0);
        let (scale_x, scale_y) = self.child_scale(rect.rotation_degrees, rect.flip_h, rect.flip_v);
        let mapped_width = rect.width * scale_x;
        let mapped_height = rect.height * scale_y;
        DrawingRect {
            x: center_x - mapped_width / 2.0,
            y: center_y - mapped_height / 2.0,
            width: mapped_width,
            height: mapped_height,
            rotation_degrees: compose_rotation(
                self.rotation_degrees,
                self.flip_h,
                self.flip_v,
                rect.rotation_degrees,
            ),
            flip_h: self.flip_h ^ rect.flip_h,
            flip_v: self.flip_v ^ rect.flip_v,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use roxmltree::Document;

    #[test]
    fn parse_xsd_bool_accepts_all_four_literals() {
        assert_eq!(parse_xsd_bool("true"), Some(true));
        assert_eq!(parse_xsd_bool("1"), Some(true));
        assert_eq!(parse_xsd_bool("false"), Some(false));
        assert_eq!(parse_xsd_bool("0"), Some(false));
        // Whitespace tolerated.
        assert_eq!(parse_xsd_bool("  1 "), Some(true));
        // Anything else is not a valid boolean.
        assert_eq!(parse_xsd_bool("yes"), None);
        assert_eq!(parse_xsd_bool(""), None);
        assert_eq!(parse_xsd_bool("TRUE"), None); // case-sensitive per XSD
    }

    fn node_from(xml: &str) -> Document<'_> {
        Document::parse(xml).unwrap()
    }

    #[test]
    fn nv_props_hidden_reads_boolean_default_false() {
        // hidden="1" and hidden="true" → hidden.
        for attr in ["1", "true"] {
            let xml = format!(r#"<cNvPr id="2" name="x" hidden="{attr}"/>"#);
            let doc = node_from(&xml);
            assert!(nv_props_hidden(doc.root_element()), "hidden={attr}");
        }
        // hidden="0" / "false" / absent → not hidden.
        for xml in [
            r#"<cNvPr id="2" name="x" hidden="0"/>"#,
            r#"<cNvPr id="2" name="x" hidden="false"/>"#,
            r#"<cNvPr id="2" name="x"/>"#,
        ] {
            let doc = node_from(xml);
            assert!(!nv_props_hidden(doc.root_element()), "xml={xml}");
        }
    }

    /// A group stretched to twice its height only.
    fn tall_group(rotation_degrees: f64) -> DrawingGroupSpec {
        DrawingGroupSpec {
            off_x: 0.0,
            off_y: 0.0,
            ext_x: 100.0,
            ext_y: 200.0,
            child_off_x: 0.0,
            child_off_y: 0.0,
            child_ext_x: 100.0,
            child_ext_y: 100.0,
            rotation_degrees,
            flip_h: false,
            flip_v: false,
        }
    }

    fn bar(rotation_degrees: f64) -> DrawingRect {
        DrawingRect {
            x: 10.0,
            y: 40.0,
            width: 80.0,
            height: 20.0,
            rotation_degrees,
            flip_h: false,
            flip_v: false,
        }
    }

    #[test]
    fn a_stretched_group_stretches_the_stored_box_of_a_turned_child() {
        let group = DrawingGroupTransform::from_group(tall_group(0.0));
        let size = |rect: DrawingRect| {
            let mapped = group.apply_rect(rect);
            // Whatever the box, its centre is mapped.
            assert!((mapped.x + mapped.width / 2.0 - 50.0).abs() < 1e-9);
            assert!((mapped.y + mapped.height / 2.0 - 100.0).abs() < 1e-9);
            (mapped.width, mapped.height)
        };
        for upright in [0.0, 44.9, 135.0, 180.0, 224.9, 315.0, -44.0, 360.0] {
            assert_eq!(size(bar(upright)), (80.0, 40.0), "{upright}");
        }
        for turned in [45.0, 90.0, 134.9, 225.0, 270.0, 314.9, -90.0, 450.0] {
            assert_eq!(size(bar(turned)), (160.0, 20.0), "{turned}");
        }
        // One flip reverses the angle, which shows at the ends of a range.
        let flipped = |flip_h, flip_v, angle| {
            size(DrawingRect {
                flip_h,
                flip_v,
                ..bar(angle)
            })
        };
        assert_eq!(flipped(true, false, 45.0), (80.0, 40.0));
        assert_eq!(flipped(false, true, 135.0), (160.0, 20.0));
        assert_eq!(flipped(true, true, 45.0), (160.0, 20.0));
    }

    #[test]
    fn a_turned_nested_group_is_stretched_as_a_child_and_its_children_follow() {
        let mut nested = tall_group(90.0);
        nested.ext_y = 100.0;
        let inner = DrawingGroupTransform::from_group(tall_group(0.0)).compose_group(nested);
        // Its box, 100 by 100, becomes 200 wide before the turn.
        let mapped = inner.apply_rect(bar(0.0));
        assert!((mapped.width - 160.0).abs() < 1e-9 && (mapped.height - 20.0).abs() < 1e-9);
        assert_eq!(mapped.rotation_degrees, 90.0);
        // A missing child extent changes no scale.
        let mut plain = nested;
        (plain.child_ext_x, plain.child_ext_y) = (0.0, 0.0);
        let same = DrawingGroupTransform::from_group(tall_group(0.0)).compose_group(plain);
        assert_eq!(same.apply_rect(bar(0.0)), mapped);
    }

    #[test]
    fn nested_group_transform_composes_scale_and_translation() {
        let outer = DrawingGroupTransform::from_group(DrawingGroupSpec {
            off_x: 10.0,
            off_y: 20.0,
            ext_x: 200.0,
            ext_y: 300.0,
            child_off_x: 5.0,
            child_off_y: 10.0,
            child_ext_x: 100.0,
            child_ext_y: 100.0,
            rotation_degrees: 0.0,
            flip_h: false,
            flip_v: false,
        });
        let nested = outer.compose_group(DrawingGroupSpec {
            off_x: 30.0,
            off_y: 40.0,
            ext_x: 50.0,
            ext_y: 80.0,
            child_off_x: 10.0,
            child_off_y: 20.0,
            child_ext_x: 25.0,
            child_ext_y: 40.0,
            rotation_degrees: 0.0,
            flip_h: false,
            flip_v: false,
        });
        let point = nested.map_point(10.0, 20.0);

        assert!((point.0 - 60.0).abs() < 1e-6);
        assert!((point.1 - 110.0).abs() < 1e-6);
    }

    #[test]
    fn group_rotation_and_flip_map_center_and_compose_leaf_properties() {
        let transform = DrawingGroupTransform::from_group(DrawingGroupSpec {
            off_x: 0.0,
            off_y: 0.0,
            ext_x: 200.0,
            ext_y: 100.0,
            child_off_x: 0.0,
            child_off_y: 0.0,
            child_ext_x: 100.0,
            child_ext_y: 100.0,
            rotation_degrees: 90.0,
            flip_h: true,
            flip_v: false,
        });
        let mapped = transform.apply_rect(DrawingRect {
            x: 10.0,
            y: 20.0,
            width: 20.0,
            height: 10.0,
            rotation_degrees: 15.0,
            flip_h: false,
            flip_v: true,
        });

        assert!((mapped.x - 105.0).abs() < 1e-6);
        assert!((mapped.y - 105.0).abs() < 1e-6);
        assert!((mapped.width - 40.0).abs() < 1e-6);
        assert!((mapped.height - 10.0).abs() < 1e-6);
        assert!((mapped.rotation_degrees - 75.0).abs() < 1e-6);
        assert!(mapped.flip_h);
        assert!(mapped.flip_v);
    }

    #[test]
    fn reflected_group_reverses_nested_and_leaf_rotation_direction() {
        let reflected = DrawingGroupTransform::from_group(DrawingGroupSpec {
            off_x: 0.0,
            off_y: 0.0,
            ext_x: 100.0,
            ext_y: 100.0,
            child_off_x: 0.0,
            child_off_y: 0.0,
            child_ext_x: 100.0,
            child_ext_y: 100.0,
            rotation_degrees: 0.0,
            flip_h: true,
            flip_v: false,
        });
        let nested = reflected.compose_group(DrawingGroupSpec {
            off_x: 0.0,
            off_y: 0.0,
            ext_x: 100.0,
            ext_y: 100.0,
            child_off_x: 0.0,
            child_off_y: 0.0,
            child_ext_x: 100.0,
            child_ext_y: 100.0,
            rotation_degrees: 330.0,
            flip_h: false,
            flip_v: false,
        });
        let mapped = reflected.apply_rect(DrawingRect {
            x: 10.0,
            y: 20.0,
            width: 30.0,
            height: 40.0,
            rotation_degrees: 330.0,
            flip_h: true,
            flip_v: false,
        });

        assert!((nested.rotation_degrees + 330.0).abs() < 1e-6);
        assert!((mapped.rotation_degrees + 330.0).abs() < 1e-6);
        assert!(!mapped.flip_h);
        assert!(!mapped.flip_v);
    }
}
