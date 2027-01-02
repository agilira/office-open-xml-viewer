//! Package-level admission of an OOXML document (ECMA-376 Part 2, OPC).
//!
//! A byte stream is an OOXML document only when all of the following hold:
//!
//! 1. it is a readable ZIP archive (Part 2 §7.3, ZIP physical mapping);
//! 2. the ZIP carries the Media Types stream `[Content_Types].xml`
//!    (Part 2 §7.2.3.1 requires it for every non-MIME physical format, and
//!    §7.3.7 fixes its ZIP item name);
//! 3. the format's main part (the `officeDocument` relationship target) is
//!    present.
//!
//! Failing any of these is a whole-input rejection, not a degraded document:
//! such input is not an OOXML package, so there is no document to degrade, and
//! a placeholder would fabricate page/sheet/slide geometry that the input never
//! declared (library policy). Damage *inside* an admitted package
//! (a malformed part, a broken slide) is a different class and stays the
//! caller's per-part degradation concern.
//!
//! The main part is the target of the package's `officeDocument` relationship
//! (Part 1 §11.3.10, §12.3.23 and §13.3.6), and its name is free: a document
//! saved by another producer has `word/document2.xml`. The parsers read the
//! conventional name, so a package without it gets that name for its main part
//! here. Library policy: only a part of the conventional folder gets it, because
//! the parsers resolve the relative targets of the main part against that
//! folder; any other package is rejected. The main
//! part is matched under part-name equivalence (§6.2.2.3), as every part read
//! is; the Media Types stream is a ZIP item, not a part, so it is matched by
//! its exact §7.3.7 item name. The interleaved Media Types
//! form (`[Content_Types].xml/[n].piece`, §7.3.7) is not readable by any
//! parser and is likewise rejected.
//!
//! The rejection crosses the WASM boundary as a string with
//! [`NOT_OOXML_PREFIX`]; the TypeScript layer reconstructs it as
//! `OoxmlError('not-ooxml')`. Resource-limit envelopes are never rewritten.

use crate::package_session::PackageSessionHandle;
use crate::resource::OoxmlFormat;

/// Machine-readable envelope for a package that is not an OOXML document.
/// Must stay in sync with `NOT_OOXML_PREFIX` in `packages/core/src/worker/error-wire.ts`.
pub const NOT_OOXML_PREFIX: &str = "OOXML_NOT_OOXML:";

const RESOURCE_LIMIT_PREFIX: &str = "OOXML_RESOURCE_LIMIT:";

/// OPC Media Types stream item name (ECMA-376 Part 2 §7.3.7).
pub const CONTENT_TYPES_ITEM: &str = "[Content_Types].xml";

/// Conventional main part read by each format parser.
pub fn main_part_name(format: OoxmlFormat) -> &'static str {
    match format {
        OoxmlFormat::Docx => "word/document.xml",
        OoxmlFormat::Xlsx => "xl/workbook.xml",
        OoxmlFormat::Pptx => "ppt/presentation.xml",
    }
}

fn not_ooxml(detail: impl std::fmt::Display) -> String {
    format!("{NOT_OOXML_PREFIX}{detail}")
}

/// Whether `error` is the [`NOT_OOXML_PREFIX`] envelope.
pub fn is_not_ooxml_error(error: &str) -> bool {
    error.starts_with(NOT_OOXML_PREFIX)
}

/// Map a ZIP container open failure to the not-OOXML envelope. A resource-limit
/// envelope is a policy decision about a possibly valid package and passes
/// through unchanged.
pub fn container_open_error(error: String) -> String {
    if error.starts_with(RESOURCE_LIMIT_PREFIX) || is_not_ooxml_error(&error) {
        error
    } else {
        not_ooxml(format!("the input is not a readable ZIP package: {error}"))
    }
}

const OFFICE_DOCUMENT_RELATIONSHIPS: [&str; 2] = [
    "http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument",
    "http://purl.oclc.org/ooxml/officeDocument/relationships/officeDocument",
];

/// Find the main part under another name than `conventional`, and let the
/// package answer to the conventional one. Whether it was found.
fn adopt_main_part(package: &PackageSessionHandle, conventional: &str) -> Result<bool, String> {
    const ROOT_RELATIONSHIPS: &str = "_rels/.rels";
    if !package.contains_entry(ROOT_RELATIONSHIPS) {
        return Ok(false);
    }
    let Ok(xml) = package.run_operation("main part", |operation| {
        operation.read_string(ROOT_RELATIONSHIPS)
    }) else {
        // A resource limit ends the session; damage leaves the part unnamed.
        return package.assert_healthy().map(|()| false);
    };
    let target = crate::depth::parse_guarded(&xml).ok().and_then(|doc| {
        crate::rels::find_internal_rel_target_by_types(&doc, &OFFICE_DOCUMENT_RELATIONSHIPS)
    });
    let Some(part) = target.and_then(|target| crate::rels::resolve_part_name("", &target)) else {
        return Ok(false);
    };
    let folder = |name: &str| {
        name.rsplit_once('/')
            .map(|(folder, _)| folder.to_ascii_lowercase())
    };
    if folder(&part) != folder(conventional) {
        return Ok(false);
    }
    Ok(package.name_part(&part, conventional))
}

/// Require an opened ZIP to be an OPC package containing the format's main part.
pub fn require_ooxml_package(
    package: &PackageSessionHandle,
    format: OoxmlFormat,
) -> Result<(), String> {
    if !package.contains_exact_entry(CONTENT_TYPES_ITEM) {
        return Err(not_ooxml(format!(
            "the ZIP archive is not an OPC package (missing {CONTENT_TYPES_ITEM})"
        )));
    }
    let main_part = main_part_name(format);
    if !package.contains_entry(main_part) && !adopt_main_part(package, main_part)? {
        return Err(not_ooxml(format!(
            "the OPC package has no main document part ({main_part})"
        )));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn zip_with(entries: &[&str]) -> Vec<u8> {
        let mut writer = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
        for name in entries {
            writer
                .start_file(*name, zip::write::SimpleFileOptions::default())
                .unwrap();
            writer.write_all(b"<x/>").unwrap();
        }
        writer.finish().unwrap().into_inner()
    }

    fn admit(entries: &[&str], format: OoxmlFormat) -> Result<(), String> {
        let package =
            PackageSessionHandle::open(zip_with(entries), format, None, None, None).unwrap();
        require_ooxml_package(&package, format)
    }

    #[test]
    fn admits_each_format_main_part_and_rejects_the_rest() {
        for format in [OoxmlFormat::Docx, OoxmlFormat::Xlsx, OoxmlFormat::Pptx] {
            let main = main_part_name(format);
            assert_eq!(admit(&[CONTENT_TYPES_ITEM, main], format), Ok(()));
            let missing_main = admit(&[CONTENT_TYPES_ITEM, "_rels/.rels"], format).unwrap_err();
            assert!(is_not_ooxml_error(&missing_main), "{missing_main}");
            assert!(missing_main.contains(main), "{missing_main}");
            let not_opc = admit(&[main], format).unwrap_err();
            assert!(is_not_ooxml_error(&not_opc), "{not_opc}");
            assert!(not_opc.contains(CONTENT_TYPES_ITEM), "{not_opc}");
        }
    }

    #[test]
    fn main_part_uses_part_name_equivalence_but_media_types_stream_is_exact() {
        assert_eq!(
            admit(
                &[CONTENT_TYPES_ITEM, "Word/Document.XML"],
                OoxmlFormat::Docx
            ),
            Ok(())
        );
        let lowercase_types = admit(
            &["[content_types].xml", "word/document.xml"],
            OoxmlFormat::Docx,
        )
        .unwrap_err();
        assert!(is_not_ooxml_error(&lowercase_types), "{lowercase_types}");
    }

    fn zip_of(entries: &[(&str, &str)]) -> Vec<u8> {
        let mut writer = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
        for (name, text) in entries {
            writer
                .start_file(*name, zip::write::SimpleFileOptions::default())
                .unwrap();
            writer.write_all(text.as_bytes()).unwrap();
        }
        writer.finish().unwrap().into_inner()
    }

    fn root_relationship(kind: &str, target: &str, mode: &str) -> String {
        format!(
            r#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="a" Type="{kind}" Target="{target}"{mode}/></Relationships>"#
        )
    }

    #[test]
    fn a_main_part_under_another_name_is_read_under_the_conventional_one() {
        for (format, part, rels) in [
            (
                OoxmlFormat::Docx,
                "word/document2.xml",
                "word/_rels/document2.xml.rels",
            ),
            (
                OoxmlFormat::Xlsx,
                "xl/workbook2.xml",
                "xl/_rels/workbook2.xml.rels",
            ),
            (OoxmlFormat::Pptx, "ppt/deck.xml", "ppt/_rels/deck.xml.rels"),
        ] {
            for kind in OFFICE_DOCUMENT_RELATIONSHIPS {
                let root = root_relationship(kind, &format!("/{part}"), "");
                let main = main_part_name(format);
                let main_rels = crate::rels::relationship_part_path(main);
                let data = zip_of(&[
                    (CONTENT_TYPES_ITEM, "<Types/>"),
                    ("_rels/.rels", &root),
                    (part, "<main/>"),
                    (rels, "<its-rels/>"),
                    // Left over from a main part that is gone.
                    (&main_rels, "<other-rels/>"),
                ]);
                let package = PackageSessionHandle::open(data, format, None, None, None).unwrap();
                require_ooxml_package(&package, format).unwrap();
                let read = |path: &str| {
                    package
                        .run_operation("read", |operation| operation.read_string(path))
                        .unwrap()
                };
                assert_eq!(read(main), "<main/>");
                assert_eq!(read(&main_rels), "<its-rels/>");
            }
        }
    }

    #[test]
    fn a_conventional_main_part_is_kept_and_a_wrong_target_is_rejected() {
        let office = OFFICE_DOCUMENT_RELATIONSHIPS[0];
        let admit_with = |root: &str, parts: &[(&str, &str)]| {
            let mut entries = vec![(CONTENT_TYPES_ITEM, "<Types/>"), ("_rels/.rels", root)];
            entries.extend_from_slice(parts);
            let package =
                PackageSessionHandle::open(zip_of(&entries), OoxmlFormat::Docx, None, None, None)
                    .unwrap();
            require_ooxml_package(&package, OoxmlFormat::Docx).map(|()| package)
        };
        // The conventional part is the one read, whatever the relationship says.
        let other = root_relationship(office, "word/other.xml", "");
        let package = admit_with(
            &other,
            &[
                ("word/document.xml", "<kept/>"),
                ("word/other.xml", "<other/>"),
            ],
        )
        .unwrap();
        assert_eq!(
            package.run_operation("read", |operation| operation
                .read_string("word/document.xml")),
            Ok("<kept/>".to_string())
        );
        let parts = [
            ("word/other.xml", "<other/>"),
            ("other/document.xml", "<x/>"),
        ];
        for root in [
            root_relationship(office, "word/absent.xml", ""),
            root_relationship(office, "word/other.xml", r#" TargetMode="External""#),
            root_relationship("urn:another", "word/other.xml", ""),
            // Its relative targets would be resolved against the wrong folder.
            root_relationship(office, "other/document.xml", ""),
            root_relationship(office, "http://host/word/other.xml", ""),
            "<Relationships".to_string(),
        ] {
            let error = admit_with(&root, &parts).err().expect(&root);
            assert!(is_not_ooxml_error(&error), "{error}");
        }
    }

    #[test]
    fn container_errors_preserve_resource_envelopes() {
        let resource = format!("{RESOURCE_LIMIT_PREFIX}{{}}");
        assert_eq!(container_open_error(resource.clone()), resource);
        assert!(is_not_ooxml_error(&container_open_error(
            "(zip container): bad".to_string()
        )));
    }
}
