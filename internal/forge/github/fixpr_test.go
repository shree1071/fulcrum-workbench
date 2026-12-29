// SPDX-License-Identifier: Apache-2.0

package github

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
	"time"
)

func TestCodeFixPRBatchesFiles(t *testing.T) {
	var calls atomic.Int32
	var uploads atomic.Int32
	started, release, done := make(chan struct{}), make(chan struct{}), make(chan struct{})
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		switch r.URL.Path {
		case "/repos/org/shop/branches/main":
			fmt.Fprint(w, `{"commit":{"sha":"base","commit":{"tree":{"sha":"original"}}}}`)
		case "/repos/org/shop/git/ref/heads/main":
			fmt.Fprint(w, `{"object":{"sha":"base"}}`)
		case "/repos/org/shop/git/commits/base":
			fmt.Fprint(w, `{"tree":{"sha":"original"}}`)
		case "/repos/org/shop/git/blobs":
			uploads.Add(1)
			fmt.Fprint(w, `{"sha":"blob"}`)
		case "/repos/org/shop/git/trees":
			var body struct {
				Base string           `json:"base_tree"`
				Tree []map[string]any `json:"tree"`
			}
			if err := json.NewDecoder(r.Body).Decode(&body); err != nil || len(body.Tree) != 5 || body.Base != "original" {
				t.Errorf("tree: %v, %v", body, err)
				return
			}
			for i, want := range []string{"source", "test €", ""} {
				e := body.Tree[i]
				if _, hasSHA := e["sha"]; hasSHA || e["content"] != want {
					t.Errorf("text entry %d: %v", i, e)
				}
			}
			if v, ok := body.Tree[3]["sha"]; !ok || v != nil || body.Tree[4]["sha"] != "blob" {
				t.Error("invalid deletion or binary upload")
			}
			fmt.Fprint(w, `{"sha":"tree"}`)
		case "/repos/org/shop/git/commits":
			fmt.Fprint(w, `{"sha":"new"}`)
		case "/repos/org/shop/git/refs":
			fmt.Fprint(w, `{}`)
		case "/repos/org/shop/pulls":
			fmt.Fprint(w, `{"number":12,"html_url":"https://github.com/org/shop/pull/12"}`)
		case "/repos/org/shop/issues/12/labels":
			close(started)
			<-release
			close(done)
		default:
			t.Errorf("unexpected %s", r.URL.Path)
		}
	}))
	defer srv.Close()
	c := New(srv.URL, "org", "shop", "main", func(context.Context) (string, error) { return "test", nil })
	c.http = srv.Client()
	files := []FixFileChange{{Path: "source", Content: []byte("source"), ExpectedBaseSHA: "base"}, {Path: "test", Content: []byte("test €")}, {Path: "empty"}, {Path: "delete", Delete: true}, {Path: "binary", Content: []byte{0xff}}}
	result := make(chan error, 1)
	go func() {
		_, num, err := c.OpenCodeFixPR(t.Context(), "org/shop", "main", "fix", "commit", "title", "body", []string{"bug"}, files)
		if err == nil && num != 12 {
			err = fmt.Errorf("unexpected number %d", num)
		}
		result <- err
	}()
	select {
	case <-started:
	case err := <-result:
		if err != nil {
			close(release)
			t.Fatal(err)
		}
		result <- err
		select {
		case <-started:
		case <-time.After(2 * time.Second):
			close(release)
			t.Fatal("labels never attempted")
		}
	case <-time.After(3 * time.Second):
		close(release)
		t.Fatal("timed out")
	}
	select {
	case err := <-result:
		if err != nil {
			t.Error(err)
		}
	case <-time.After(time.Second):
		t.Error("PR link blocked by labels")
	}
	close(release)
	<-done
	if uploads.Load() != 1 || calls.Load() != 7 {
		t.Errorf("got %d uploads, %d calls", uploads.Load(), calls.Load())
	}
}

func TestCodeFixPRRejectsMovedBase(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet {
			t.Error("unexpected write")
		}
		fmt.Fprint(w, `{"commit":{"sha":"new","commit":{"tree":{"sha":"tree"}}}}`)
	}))
	defer srv.Close()
	c := New(srv.URL, "org", "shop", "main", func(context.Context) (string, error) { return "test", nil })
	c.http = srv.Client()
	_, _, err := c.OpenCodeFixPR(t.Context(), "org/shop", "main", "fix", "commit", "title", "body", nil, []FixFileChange{{Path: "foo", ExpectedBaseSHA: "old"}})
	if err == nil {
		t.Fatal("accepted stale patch")
	}
}
