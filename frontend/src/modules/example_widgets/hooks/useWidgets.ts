import { useQuery } from "@tanstack/react-query";
import { api, prepareImageUpload, useAppMutation } from "@/module-sdk";
import type {
  Widget,
  WidgetCreateInput,
  WidgetPage,
  WidgetUpdate,
} from "./types";

const QUERY_KEY = ["example-widgets"];

export function useWidgets() {
  return useQuery<WidgetPage>({
    queryKey: QUERY_KEY,
    queryFn: async () => {
      const response = await api.get<WidgetPage>("/example-widgets");
      return response.data;
    },
  });
}

export function useCreateWidget() {
  return useAppMutation<Widget, WidgetCreateInput>(
    async (data) => {
      const response = await api.post<Widget>("/example-widgets", data);
      return response.data;
    },
    (queryClient) => {
      queryClient.invalidateQueries({ queryKey: QUERY_KEY });
    },
  );
}

export function useUpdateWidget() {
  return useAppMutation<Widget, { id: string; data: WidgetUpdate }>(
    async ({ id, data }) => {
      const response = await api.patch<Widget>(`/example-widgets/${id}`, data);
      return response.data;
    },
    (queryClient) => {
      queryClient.invalidateQueries({ queryKey: QUERY_KEY });
    },
  );
}

export function useDeleteWidget() {
  return useAppMutation<void, string>(
    async (id) => {
      await api.delete(`/example-widgets/${id}`);
    },
    (queryClient) => {
      queryClient.invalidateQueries({ queryKey: QUERY_KEY });
    },
  );
}

/** The picture the widget's public page shows. */
export function useSetWidgetPicture() {
  return useAppMutation<void, { id: string; file: File }>(
    async ({ id, file }) => {
      const body = new FormData();
      body.append("picture", await prepareImageUpload(file));
      await api.put(`/example-widgets/${id}/picture`, body);
    },
    // Nothing on this screen reads the picture.
    () => {},
  );
}
