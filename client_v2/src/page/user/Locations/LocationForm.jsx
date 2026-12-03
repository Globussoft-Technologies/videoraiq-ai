import React, { useEffect, useState } from "react";
import { useFormik } from "formik";
import * as Yup from "yup";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import { createLocation, updateLocation } from "./Api";
import { limitedTextError } from "@/utils/limitedText";

const isKhanbas = import.meta.env.VITE_KHANBAS === "true";

const EMP_LOCATION_ID_PATTERN = /^[A-Z0-9_-]{3,20}$/;

const LocationForm = ({
  trigger,
  initialValues = null,
  mode = "create",
  onSave,
}) => {
  const [open, setOpen] = useState(false);
  const [nameWarning, setNameWarning] = useState("");

  const schema = Yup.object().shape({
    locationName: Yup.string()
      .required("Location name is required")
      .test("name-format", function (value) {
        if (mode === "edit" && value === initialValues?.locationName) return true;
        if (!value?.trim()) return this.createError({ message: "Location name is required" });
        const error = limitedTextError(value || "");
        return error ? this.createError({ message: error }) : true;
      }),
    empLocationId: Yup.string()
      .test(
        "format",
        "Must be 3-20 characters: A-Z, 0-9, - or _ only (no spaces)",
        (value) => !value || EMP_LOCATION_ID_PATTERN.test(value)
      ),
  });

  const formik = useFormik({
    initialValues: {
      locationName: initialValues?.locationName || "",
      empLocationId: initialValues?.empLocationId || "",
    },
    validationSchema: schema,
    onSubmit: async (values, helpers) => {
      if (isKhanbas && mode === "create") {
        helpers.setSubmitting(false);
        return;
      }
      try {
        if (mode === "create") {
          const response = await createLocation(values);
          if (response?.data?.statusCode === 200) {
            toast.success(response?.data?.body?.message || "Location created successfully");
            if (onSave) onSave();
            setOpen(false);
          }
        } else {
          const response = await updateLocation(initialValues._id, values);
          if (response?.data?.statusCode === 200) {
            toast.success(response?.data?.body?.message || "Location updated successfully");
            if (onSave) onSave();
            setOpen(false);
          }
        }
      } catch (err) {
        toast.error(err?.response?.data?.body?.message || "Something went wrong");
      } finally {
        helpers.setSubmitting(false);
      }
    },
    enableReinitialize: true,
  });

  useEffect(() => {
    if (!open) {
      formik.resetForm();
      setNameWarning("");
    }
  }, [open]);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent
        className={`bg-[var(--bg1solid)] border border-[var(--bd)] rounded-[18px] p-4 sm:p-5 shadow-xl w-[92vw] max-w-[420px] max-h-[90vh] overflow-y-auto overflow-x-hidden top-1/2 left-1/2 translate-x-[-50%] translate-y-[-50%] hide-scrollbar scrollbar-hide${mode === "edit" ? " vq-gradient-buttons" : ""}`}
        closeBtn="text-[var(--tx2)] hover:text-[var(--tx)] transition-colors top-4 right-4"
      >
        <DialogHeader>
          <DialogTitle className="text-base sm:text-lg font-semibold text-[var(--tx)] text-center">
            {mode === "edit" ? "Edit Location" : "Add New Location"}
          </DialogTitle>
          <DialogDescription className="text-xs text-[var(--tx3)] text-center">
            {mode === "edit" ? "Update location details." : "Enter details for the new location."}
          </DialogDescription>
        </DialogHeader>

        <div className="bg-[var(--bg2)] p-3 sm:p-4 rounded-lg border border-[var(--bd)] mt-3 sm:mt-4">
          <form onSubmit={formik.handleSubmit} className="space-y-3 sm:space-y-4">
            <div>
              <label className="text-xs text-[var(--tx2)] mb-1 ml-1 block">
                Location Name <span className="text-[var(--crit)]">*</span>
              </label>
              <Input
                name="locationName"
                placeholder="e.g. Banglore"
                value={formik.values.locationName}
                onChange={(e) => {
                  const next = e.target.value;
                  const error = limitedTextError(next);
                  const legacy = mode === "edit" && !!limitedTextError(initialValues?.locationName || "");
                  if (!error || (legacy && next.length < formik.values.locationName.length)) {
                    formik.setFieldValue("locationName", next);
                  }
                  setNameWarning(error);
                }}
                onBlur={formik.handleBlur}
                className="border border-[var(--bd)] bg-[var(--bg3)] text-[var(--tx)] shadow-none rounded-[10px]"
              />
              {nameWarning && <div className="text-[var(--crit)] text-[10px] mt-1 ml-1">{nameWarning}</div>}
              {formik.touched.locationName && formik.errors.locationName && (
                <div className="text-[var(--crit)] text-[10px] mt-1 ml-1">
                  {formik.errors.locationName}
                </div>
              )}
            </div>

            <div>
              <label className="text-xs text-[var(--tx2)] mb-1 ml-1 block">
                Employee Location ID
              </label>
              <Input
                name="empLocationId"
                placeholder="e.g. BLR001"
                value={formik.values.empLocationId}
                onChange={(e) => {
                  const cleaned = e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, "");
                  formik.setFieldValue("empLocationId", cleaned);
                }}
                onBlur={formik.handleBlur}
                maxLength={20}
                className="border border-[var(--bd)] bg-[var(--bg3)] text-[var(--tx)] shadow-none rounded-[10px]"
              />
              {formik.touched.empLocationId && formik.errors.empLocationId && (
                <div className="text-[var(--crit)] text-[10px] mt-1 ml-1">
                  {formik.errors.empLocationId}
                </div>
              )}
            </div>

            <DialogFooter className="mt-6 flex flex-row justify-end gap-3">
              <Button
                type="button"
                variant="outline"
                onClick={() => setOpen(false)}
                className="rounded-[10px] border-[var(--bd)] text-[var(--tx2)] hover:bg-[var(--bg3)] hover:text-[var(--tx)] bg-transparent transition-colors"
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={formik.isSubmitting || !!nameWarning || (isKhanbas && mode === "create")}
                className={`vq-primary-gradient inline-flex items-center gap-1.5 bg-[var(--blue)] hover:opacity-95 active:scale-95 text-white rounded-[10px] transition-all cursor-pointer shadow-sm shadow-[var(--blue)]/20 disabled:opacity-50 disabled:cursor-not-allowed ${isKhanbas && mode === "create" ? 'khanbas-disabled-action' : ''}`}
              >
                {mode === "edit" ? "Update Location" : "Add Location"}
              </Button>
            </DialogFooter>
          </form>
        </div>
      </DialogContent>
    </Dialog>
  );
};

export default LocationForm;
