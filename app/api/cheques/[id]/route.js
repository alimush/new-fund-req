import { NextResponse } from "next/server";
import dbConnect from "@/lib/mongodb";
import { cookies } from "next/headers";
import mongoose from "mongoose";
import Cheque from "@/models/Cheque";
import Voucher from "@/models/Voucher";
import { requireChequeAccess } from "@/lib/cheques/chequeAuth";
import { canDeleteCheque } from "@/lib/cheques/chequePermissions";

export const runtime = "nodejs";

function sanitizeAttachment(att) {
  if (!att?.url) return null;
  const contentType =
    att.contentType || (att.url.endsWith(".pdf") ? "application/pdf" : "image/png");
  const key = String(att.key || "").trim();
  const out = {
    name: att.name || "Attachment",
    url: att.url,
    contentType,
    size: Number(att.size || 0),
    uploadedAt: att.uploadedAt ? new Date(att.uploadedAt) : new Date(),
  };
  if (key) out.key = key;
  return out;
}

function normalizeChequeDoc(doc) {
  if (!doc) return doc;
  return {
    ...doc,
    _id: doc._id?.toString?.() || doc._id,
    attachments: Array.isArray(doc.attachments) ? doc.attachments : [],
  };
}

export async function GET(_req, { params }) {
  try {
    await dbConnect();

    const cookieStore = await cookies();
    const userId = cookieStore.get("userId")?.value;
    if (!userId) {
      return NextResponse.json(
        { success: false, error: "Unauthorized" },
        { status: 401 }
      );
    }

    const access = await requireChequeAccess(userId);
    if (!access.ok) return access.res;

    const { id: rawId } = await params;
    const id = String(rawId || "").trim();
    if (!id || !mongoose.Types.ObjectId.isValid(id)) {
      return NextResponse.json(
        { success: false, error: "معرّف صك غير صالح" },
        { status: 400 }
      );
    }

    const doc = await Cheque.findById(id).lean();
    if (!doc) {
      return NextResponse.json(
        { success: false, error: "الصك غير موجود" },
        { status: 404 }
      );
    }

    return NextResponse.json({ success: true, data: normalizeChequeDoc(doc) });
  } catch (err) {
    console.error("❌ Cheque GET by id:", err);
    return NextResponse.json(
      { success: false, error: err.message },
      { status: 500 }
    );
  }
}

export async function PUT(req, { params }) {
  try {
    await dbConnect();

    const cookieStore = await cookies();
    const userId = cookieStore.get("userId")?.value;
    if (!userId) {
      return NextResponse.json(
        { success: false, error: "Unauthorized" },
        { status: 401 }
      );
    }

    const access = await requireChequeAccess(userId);
    if (!access.ok) return access.res;

    const { id: rawId } = await params;
    const id = String(rawId || "").trim();
    if (!id || !mongoose.Types.ObjectId.isValid(id)) {
      return NextResponse.json(
        { success: false, error: "معرّف صك غير صالح" },
        { status: 400 }
      );
    }

    const body = await req.json();

    if (body?.voidCheque === true) {
      const cleanAttachment = sanitizeAttachment(body.attachment);
      const setFields = {
        status: "void",
        voidedAt: new Date(),
        voidedBy: String(userId),
      };
      if (cleanAttachment) {
        setFields.voidAttachment = cleanAttachment;
      }

      // strict:false حتى ينحفظ voidAttachment حتى لو الموديل القديم مخزّن بالكاش (dev)
      const updated = await Cheque.findOneAndUpdate(
        { _id: id, status: { $ne: "void" } },
        { $set: setFields },
        { new: true, strict: false }
      ).lean();

      if (!updated) {
        const existing = await Cheque.exists({ _id: id });
        return NextResponse.json(
          {
            success: false,
            error: existing ? "هذا الصك مبطّل مسبقاً" : "الصك غير موجود",
          },
          { status: existing ? 409 : 404 }
        );
      }

      return NextResponse.json({ success: true, data: normalizeChequeDoc(updated) });
    }

    if (body?.attachment) {
      const cleanAttachment = sanitizeAttachment(body.attachment);
      if (!cleanAttachment) {
        return NextResponse.json(
          { success: false, error: "بيانات المرفق غير صالحة" },
          { status: 400 }
        );
      }

      const updated = await Cheque.findByIdAndUpdate(
        id,
        { $push: { attachments: cleanAttachment } },
        { new: true }
      ).lean();

      if (!updated) {
        return NextResponse.json(
          { success: false, error: "الصك غير موجود" },
          { status: 404 }
        );
      }

      return NextResponse.json({ success: true, data: normalizeChequeDoc(updated) });
    }

    if (body?.deleteAttachmentKey || body?.deleteAttachmentUrl) {
      const deleteKey = String(body.deleteAttachmentKey || "").trim();
      const deleteUrl = String(body.deleteAttachmentUrl || "").trim();
      if (!deleteKey && !deleteUrl) {
        return NextResponse.json(
          { success: false, error: "معرّف الاتاج غير صالح" },
          { status: 400 }
        );
      }

      const existing = await Cheque.findById(id).lean();
      if (!existing) {
        return NextResponse.json(
          { success: false, error: "الصك غير موجود" },
          { status: 404 }
        );
      }

      const before = Array.isArray(existing.attachments) ? existing.attachments : [];
      const nextAttachments = before.filter((a) => {
        if (deleteKey && String(a?.key || "").trim() === deleteKey) return false;
        if (deleteUrl && String(a?.url || "").trim() === deleteUrl) return false;
        return true;
      });

      if (nextAttachments.length === before.length) {
        return NextResponse.json(
          { success: false, error: "لم يُعثر على الاتاج المطلوب" },
          { status: 404 }
        );
      }

      const updated = await Cheque.findByIdAndUpdate(
        id,
        { $set: { attachments: nextAttachments } },
        { new: true }
      ).lean();

      return NextResponse.json({ success: true, data: normalizeChequeDoc(updated) });
    }

    return NextResponse.json(
      { success: false, error: "طلب غير مدعوم" },
      { status: 400 }
    );
  } catch (err) {
    console.error("❌ Cheque PUT by id:", err);
    return NextResponse.json(
      { success: false, error: err.message },
      { status: 500 }
    );
  }
}

/** حذف صك نهائياً — يتطلب صلاحية صكوك */
export async function DELETE(_req, { params }) {
  try {
    await dbConnect();

    const cookieStore = await cookies();
    const userId = cookieStore.get("userId")?.value;
    if (!userId) {
      return NextResponse.json(
        { success: false, error: "Unauthorized" },
        { status: 401 }
      );
    }

    const access = await requireChequeAccess(userId);
    if (!access.ok) return access.res;

    if (!canDeleteCheque(access.perms)) {
      return NextResponse.json(
        { success: false, error: "ليس لديك صلاحية حذف الصكوك" },
        { status: 403 }
      );
    }

    const { id: rawId } = await params;
    const id = String(rawId || "").trim();
    if (!id || !mongoose.Types.ObjectId.isValid(id)) {
      return NextResponse.json(
        { success: false, error: "معرّف صك غير صالح" },
        { status: 400 }
      );
    }

    const deleted = await Cheque.findByIdAndDelete(id).lean();
    if (!deleted) {
      return NextResponse.json(
        { success: false, error: "الصك غير موجود" },
        { status: 404 }
      );
    }

    // فك ربط الوصولات المرتبطة بهذا الصك (يبقى رقم الصك المكتوب في الوصل)
    const unlink = await Voucher.updateMany(
      { chequeId: deleted._id },
      { $set: { chequeId: null } }
    );

    console.info(
      `🗑️ Cheque deleted: ${id} (no. ${deleted.chequeNumber || "—"}) by user ${userId}; unlinked vouchers: ${unlink.modifiedCount || 0}`
    );

    return NextResponse.json({
      success: true,
      data: { _id: id, unlinkedVouchers: unlink.modifiedCount || 0 },
    });
  } catch (err) {
    console.error("❌ Cheque DELETE by id:", err);
    return NextResponse.json(
      { success: false, error: err.message },
      { status: 500 }
    );
  }
}
